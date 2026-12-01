import { useEffect, useState } from "react";
import { FAULT_LABELS, INJECT_LABELS, MODEL_LABELS, timeText } from "../hooks/aiEvents";
import { fmtCurrent } from "../hooks/packCurrent";

// 개요 맨 위 "지금 배터리가 뭘 하고 있나" 큰 배너.
// 텔레메트리 한 샘플(엣지 normalized_sample_v1)에 다 들어 있다:
//   controller_state / trip_reason      → 차단
//   heater_pwm_command / esr·leak mask   → 고장 주입 중 (fault_requested.purpose === "balance" 인 누설은 밸런싱)
//   charge_commanded / discharge_commanded → 충전 / 방전
//   phase / scenario_id                  → 엣지가 지금 하는 단계 (시연 모드면 scenario_id 에 "_demo_")
// alerts: useFaultAlerts 목록 (최신이 앞) — 차단 원인·고장 발생 시각을 붙인다.

const PHASE_TEXT = {
  starting: "엣지 시작 중", session: "Nano 세션 준비", charge: "충전", drain: "방전",
  hold: "전압 유지 모드", passive: "수동 감시 (출력 없음)", discharge_done: "방전 완료",
  balance_pre: "셀 전압 맞추는 중", balance_top: "셀 전압 맞추는 중",
  heat_cooldown: "셀 식히는 중", demo_cooldown: "셀 식히는 중",
  demo_prep: "시연 준비 (충전·밸런싱)", demo_operating: "정상 운전 — AI 실시간 감시 중",
  demo_watch: "고장 후 관찰", demo_rest: "다음 시연 대기", trip_recovery: "차단 후 복구 대기",
};

const bitsToCells = (mask) => [0, 1, 2, 3].filter((i) => (Number(mask) || 0) & (1 << i)).map((i) => i + 1);

/** 샘플 → { state, cells, faultType } */
function liveState(s, trip, stale) {
  if (stale) return { state: "stale" };
  if (!s) return { state: "waiting" };
  if (trip) return { state: "tripped" };
  const heat = (s.heater_pwm_command ?? []).map((v, i) => (v > 0 ? i + 1 : null)).filter(Boolean);
  const esr = bitsToCells(s.esr_command_mask);
  const leak = bitsToCells(s.leak_command_mask);
  const balancing = leak.length > 0 && s.fault_requested?.purpose === "balance";
  if (heat.length) return { state: "inject", cells: heat, faultType: "HEAT" };
  if (esr.length) return { state: "inject", cells: esr, faultType: "ESR" };
  if (leak.length && !balancing) return { state: "inject", cells: leak, faultType: "LEAK" };
  if (balancing) return { state: "balance", cells: leak };
  if (s.charge_commanded) return { state: "charge" };
  if (s.discharge_commanded) return { state: "discharge" };
  return { state: "idle" };
}

const STYLE = {
  tripped: "bg-red-600 text-white border-red-800",
  inject: "bg-amber-400 text-amber-950 border-amber-600",
  charge: "bg-blue-600 text-white border-blue-800",
  discharge: "bg-violet-600 text-white border-violet-800",
  balance: "bg-sky-100 text-sky-900 border-sky-400",
  idle: "bg-emerald-50 text-emerald-900 border-emerald-400",
  stale: "bg-slate-300 text-slate-800 border-slate-500",
  waiting: "bg-white text-slate-500 border-slate-200",
};

export default function LiveStatus({ sample, trip, stale, alerts }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);

  const st = liveState(sample, trip, stale);
  const demo = String(sample?.scenario_id ?? "").includes("_demo_");
  const phase = sample?.phase;
  const volts = (sample?.cell_voltage_v ?? []).filter((v) => v != null);
  const pack = volts.length ? volts.reduce((a, b) => a + b, 0).toFixed(2) : null;
  const amps = fmtCurrent(sample?.pack_current_a);   // INA219 팩 전류, 없으면 "--"
  const ago = (iso) => (iso && now ? Math.max(0, Math.round((now - Date.parse(iso)) / 1000)) : null);

  let icon, title, sub;
  if (st.state === "tripped") {
    const cut = alerts.find((a) => (a.kind === "cutoff" || a.kind === "trip") && ago(a.at) < 300);
    icon = "⛔";
    title = "배터리 차단됨 — 충전·방전 중단";
    sub = cut?.kind === "cutoff"
      ? `엣지 AI 가 Cell ${cut.cell} ${FAULT_LABELS[cut.faultType] ?? cut.faultType} 고장으로 판정해 차단 · ${MODEL_LABELS[cut.model] ?? cut.model ?? ""} ${cut.version ?? ""}${
        cut.details?.detect_latency_s != null ? ` · 고장 발생 ${cut.details.detect_latency_s}초 만에 탐지` : ""}`
      : `${trip.reason ?? "TRIP"}${trip.label ? ` (${trip.label})` : ""} — 팩 보호 동작으로 모든 출력이 꺼졌습니다`;
    if (phase === "trip_recovery" && demo) sub += " · 잠시 뒤 자동 복구";
  } else if (st.state === "inject") {
    const inj = alerts.find((a) => a.kind === "inject" && st.cells.includes(a.cell) && ago(a.at) < 600);
    const det = inj && alerts.find((a) => a.kind === "detect" && a.match !== "balance" && a.at >= inj.at);
    icon = "⚠️";
    title = `고장 발생 — Cell ${st.cells.join(", ")} ${INJECT_LABELS[st.faultType]}`;
    sub = det ? `AI 가 ${Math.round((Date.parse(det.at) - Date.parse(inj.at)) / 100) / 10}초 만에 탐지 — 차단 판단 중`
      : `AI 판정 대기 중…${inj ? ` ${ago(inj.at)}초 경과` : ""}`;
  } else if (st.state === "charge") {
    icon = "⚡"; title = "충전 중"; sub = `팩 ${pack ?? "--"} V · ${amps}`;
  } else if (st.state === "discharge") {
    icon = "🔻"; title = "방전 중"; sub = `팩 ${pack ?? "--"} V · ${amps}`;
  } else if (st.state === "balance") {
    icon = "⚖️"; title = `셀 밸런싱 — Cell ${st.cells.join(", ")} 방전`; sub = "셀 전압을 맞추는 정상 동작입니다 (고장 아님)";
  } else if (st.state === "idle") {
    icon = "✅"; title = PHASE_TEXT[phase] ?? "대기 — 충방전 출력 꺼짐"; sub = `팩 ${pack ?? "--"} V · ${amps} · 이상 없음`;
  } else if (st.state === "stale") {
    icon = "📡"; title = "데이터 수신 중단"; sub = "엣지 또는 브로커 연결을 확인하세요";
  } else {
    icon = "…"; title = "실시간 데이터 대기 중"; sub = "";
  }

  return (
    <section role="status" data-live-state={st.state}
      className={`rounded-xl border-4 px-6 py-5 mb-4 shadow ${STYLE[st.state]} ${
        st.state === "tripped" || st.state === "inject" ? "animate-pulse" : ""}`}>
      <div className="flex items-center gap-5">
        <div className="text-6xl leading-none">{icon}</div>
        <div className="flex-1 min-w-0">
          <div className="text-4xl font-black leading-tight">{title}</div>
          {sub && <div className="text-lg font-semibold mt-1 opacity-90">{sub}</div>}
        </div>
        <div className="text-right text-sm opacity-80 shrink-0">
          {demo && <div className="font-bold text-base">시연 모드</div>}
          {phase && <div>{PHASE_TEXT[phase] ?? phase}</div>}
          {sample?.timestamp_utc && <div className="text-xs">{timeText(sample.timestamp_utc)}</div>}
        </div>
      </div>
      {demo && <DemoSteps state={st.state} phase={phase} alerts={alerts} ago={ago} />}
    </section>
  );
}

// 시연 흐름: 준비 → 정상 운전(AI 감시) → 고장 발생 → AI 탐지 → 배터리 차단 → 복구
const STEPS = ["준비", "정상 운전 · AI 감시", "고장 발생", "AI 탐지", "배터리 차단", "복구"];

function DemoSteps({ state, phase, alerts, ago }) {
  let at = 0;
  if (state === "tripped") at = 4;
  else if (state === "inject") {
    const inj = alerts.find((a) => a.kind === "inject" && ago(a.at) < 600);
    at = inj && alerts.some((a) => a.kind === "detect" && a.match !== "balance" && a.at >= inj.at) ? 3 : 2;
  } else if (phase === "demo_operating") at = 1;
  else if (phase === "demo_watch") at = 3;
  else if (phase === "demo_rest" || phase === "trip_recovery") at = 5;
  return (
    <ol className="flex gap-2 mt-4 text-sm font-semibold">
      {STEPS.map((label, i) => (
        <li key={label} className={`flex-1 text-center rounded-md py-1.5 ${
          i === at ? "bg-black/70 text-white" : i < at ? "bg-black/20" : "bg-white/40 opacity-70"}`}>
          {i + 1}. {label}
        </li>
      ))}
    </ol>
  );
}
