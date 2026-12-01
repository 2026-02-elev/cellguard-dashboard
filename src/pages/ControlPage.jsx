import { useCallback, useEffect, useRef, useState } from "react";
import { sendCommand, getCommandResults } from "../api/commands";
import { getLatestTelemetry } from "../api/cells";
import { getMe } from "../api/auth";
import { normalizeCells } from "../hooks/useCellData";
import { errorText } from "../hooks/usePolling";
import { currentQualityText, fmtCurrent } from "../hooks/packCurrent";

const PIN_KEY = "cg_command_pin";
const POLL_MS = 3000;

// 엣지가 텔레메트리에 싣는 phase → 화면 문구
const PHASE_LABELS = {
  passive: "대기 (출력 꺼짐, 측정만)",
  charge: "충전 중",
  drain: "방전 중",
  hold: "충전 유지 중",
  discharge_done: "방전 완료 (대기)",
  session: "세션 준비 (셀프 테스트)",
  demo_cooldown: "시연 준비: 냉각 대기",
  demo_prep: "시연 준비: 충전",
  demo_operating: "시연: 정상 운전 중",
  demo_watch: "시연: 고장 감시 중",
  demo_rest: "시연: 다음 회차 대기",
  trip_recovery: "차단됨: 복구 대기 (60초 뒤 자동)",
  stim_heat: "고장 주입: 과열",
  stim_leak: "고장 주입: 누설",
  stim_esr: "고장 주입: ESR",
  esr_injection: "고장 주입: ESR",
  stim_control: "고장 주입: 대조",
};

const FAULTS = [
  { id: "heat", label: "과열 (HEAT)" },
  { id: "leak", label: "누설 (LEAK)" },
  { id: "esr", label: "내부저항 증가 (ESR)" },
];

const readPin = () => {
  try { return sessionStorage.getItem(PIN_KEY) ?? ""; } catch { return ""; }
};
const savePin = (pin) => {
  try { sessionStorage.setItem(PIN_KEY, pin); } catch { /* 저장 못 해도 입력은 유지된다 */ }
};

function Section({ title, hint, children }) {
  return (
    <section className="bg-white rounded border border-slate-200 p-4">
      <h2 className="font-semibold text-slate-800">{title}</h2>
      {hint && <p className="text-xs text-slate-500 mt-1 mb-3">{hint}</p>}
      <div className="flex flex-wrap items-end gap-3 mt-2">{children}</div>
    </section>
  );
}

function Btn({ onClick, disabled, tone = "dark", children }) {
  const tones = {
    dark: "bg-slate-800 text-white hover:bg-slate-700",
    light: "border border-slate-300 text-slate-700 hover:bg-slate-50",
    danger: "bg-red-600 text-white hover:bg-red-500",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`text-sm px-4 py-2 rounded disabled:opacity-40 disabled:cursor-not-allowed ${tones[tone]}`}
    >
      {children}
    </button>
  );
}

function NumberField({ label, value, onChange, min = 150, max = 950 }) {
  return (
    <label className="text-xs text-slate-600 flex flex-col gap-1">
      {label}
      <input
        type="number" value={value} min={min} max={max} step={10}
        onChange={(e) => onChange(e.target.value)}
        className="border border-slate-300 rounded px-2 py-1.5 w-28 text-sm text-slate-800"
      />
    </label>
  );
}

/** 시연용 제어판 — 모드 전환, 충전/방전, 특정 고장 재현, 이력 초기화 */
export default function ControlPage({ deviceId, runId }) {
  const [pin, setPin] = useState(readPin);
  const [holdMv, setHoldMv] = useState(700);
  const [dischargeMv, setDischargeMv] = useState(400);
  const [kind, setKind] = useState("leak");
  const [cell, setCell] = useState(2);
  const [aiCutoff, setAiCutoff] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);      // { tone: "ok" | "error", text }
  const [status, setStatus] = useState(null);      // 최신 텔레메트리 샘플
  const [acks, setAcks] = useState([]);
  const [pollError, setPollError] = useState(null);   // { status, results, since } — 갱신 실패를 숨기지 않는다
  const alive = useRef(true);

  useEffect(() => () => { alive.current = false; }, []);

  // 현재 상태(phase)와 엣지의 명령 처리 결과를 3초마다 갱신한다
  useEffect(() => {
    if (!runId || !deviceId) return undefined;
    let cancelled = false;
    // 둘을 따로 받는다: 한쪽이 실패해도 다른 쪽은 갱신하고, 실패는 화면에 그대로 보여 준다(다음 주기에 다시 시도)
    const tick = async () => {
      const [latest, results] = await Promise.allSettled([getLatestTelemetry(runId), getCommandResults(deviceId)]);
      if (cancelled) return;
      // getLatestTelemetry 가 {item} 래핑을 이미 풀어 준다 (api/cells.js unwrapLatest)
      if (latest.status === "fulfilled") setStatus(latest.value.data ?? null);
      if (results.status === "fulfilled") setAcks(results.value.data?.items ?? []);
      setPollError((prev) => {
        const next = {
          status: latest.status === "rejected" ? errorText(latest.reason) : null,
          results: results.status === "rejected" ? errorText(results.reason) : null,
        };
        if (!next.status && !next.results) return null;
        return { ...next, since: prev?.since ?? new Date() };
      });
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [runId, deviceId]);

  const send = useCallback(async (label, body, { confirm } = {}) => {
    if (!pin) { setNotice({ tone: "error", text: "PIN 을 먼저 입력하세요." }); return; }
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setNotice(null);
    try {
      await sendCommand(deviceId, body, pin);
      savePin(pin);
      if (alive.current) setNotice({ tone: "ok", text: `${label} 명령을 보냈습니다. 엣지가 받으면 아래 처리 결과에 나타납니다.` });
    } catch (e) {
      // 명령은 JWT + PIN 둘 다 필요하다(계약 F). 401 은 PIN 이 틀렸거나 로그인이 만료된 경우 —
      // 서버 메시지를 그대로 보여 주고, 로그인 쪽인지 /auth/me 로 확인한다(만료면 로그인 화면으로)
      if (e.status === 401) getMe().catch(() => {});
      const text = e.code === "COMMANDS_DISABLED" ? "서버에 명령 PIN 이 설정되지 않았습니다."
        : e.status === 401 ? (e.message || "PIN 이 올바르지 않습니다.")
        : `${label} 실패: ${e.message}`;
      if (alive.current) setNotice({ tone: "error", text });
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [deviceId, pin]);

  const cells = status ? normalizeCells(status) : [];
  const phase = status?.phase ?? null;
  const tripped = status?.controller_state === "TRIPPED";
  const target = (v, fallback) => (Number(v) >= 150 && Number(v) <= 950 ? Number(v) : fallback);

  return (
    <div className="p-6 max-w-5xl mx-auto flex flex-col gap-4">
      <h1 className="text-2xl font-bold text-slate-800">제어 — {deviceId}</h1>

      <section className="bg-white rounded border border-slate-200 p-4 flex flex-wrap gap-6 items-center">
        <div>
          <div className="text-xs text-slate-500">현재 동작</div>
          <div className={`text-lg font-semibold ${tripped ? "text-red-600" : "text-slate-800"}`}>
            {tripped ? "차단됨 (TRIPPED)" : PHASE_LABELS[phase] ?? phase ?? "확인 중…"}
          </div>
          {status?.trip_reason && status.trip_reason !== "NONE" && (
            <div className="text-xs text-red-600">사유: {status.trip_reason}</div>
          )}
        </div>
        <div className="flex gap-4 text-sm text-slate-700">
          {cells.map((c) => (
            <div key={c.cellId}>
              <div className="text-xs text-slate-500">Cell {c.cellId}</div>
              {c.voltage != null ? `${c.voltage.toFixed(3)} V` : "--"}
              <div className="text-xs text-slate-500">{c.temperature != null ? `${c.temperature.toFixed(1)} °C` : "--"}</div>
            </div>
          ))}
          {status && (
            <div title={status.current_quality ?? ""}>
              <div className="text-xs text-slate-500">팩 전류</div>
              {fmtCurrent(status.pack_current_a)}
              {currentQualityText(status.current_quality) && (
                <div className="text-xs text-slate-500">{currentQualityText(status.current_quality)}</div>
              )}
            </div>
          )}
        </div>
        <label className="ml-auto text-xs text-slate-600 flex flex-col gap-1">
          명령 PIN
          <input
            type="password" value={pin} autoComplete="off"
            onChange={(e) => setPin(e.target.value)}
            className="border border-slate-300 rounded px-2 py-1.5 w-36 text-sm text-slate-800"
          />
        </label>
      </section>

      {pollError && (
        <div role="alert" className="text-sm rounded px-3 py-2 bg-amber-50 text-amber-800">
          상태 갱신 실패 ({pollError.since.toLocaleTimeString()}부터, {POLL_MS / 1000}초마다 다시 시도)
          {pollError.status && <div className="text-xs">· 현재 상태(텔레메트리): {pollError.status}</div>}
          {pollError.results && <div className="text-xs">· 명령 처리 결과: {pollError.results}</div>}
        </div>
      )}

      {notice && (
        <div className={`text-sm rounded px-3 py-2 ${notice.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
          {notice.text}
        </div>
      )}

      <Section title="모드" hint="모드는 바꾸기 전까지 계속 동작한다. 다른 모드를 누르면 지금 동작을 멈추고 바꾼다.">
        <Btn disabled={busy} onClick={() => send("시연모드", { command: "mode", mode: "demo" })}>
          시연모드
        </Btn>
        <NumberField label="충전 유지 목표 (mV/셀)" value={holdMv} onChange={setHoldMv} />
        <Btn disabled={busy} onClick={() => send("충전유지모드", { command: "mode", mode: "hold", target_mv: target(holdMv, 700) })}>
          충전유지모드
        </Btn>
        <NumberField label="방전 목표 (mV/셀)" value={dischargeMv} onChange={setDischargeMv} />
        <Btn disabled={busy} onClick={() => send("방전모드", { command: "mode", mode: "discharge", target_mv: target(dischargeMv, 400) },
          { confirm: "방전모드를 시작할까요? 셀을 목표 전압까지 방전합니다." })}>
          방전모드
        </Btn>
        <Btn tone="light" disabled={busy} onClick={() => send("정지", { command: "mode", mode: "passive" })}>
          정지 (대기)
        </Btn>
      </Section>

      <Section title="직접 명령" hint="한 번만 실행하고 끝난다 (모드는 그대로). 충전은 가장 높은 셀이 목표에 닿을 때까지, 방전은 가장 낮은 셀이 목표에 닿을 때까지.">
        <NumberField label="충전 목표 (mV/셀)" value={holdMv} onChange={setHoldMv} />
        <Btn disabled={busy} onClick={() => send("충전", { command: "charge", target_mv: target(holdMv, 700) })}>
          충전
        </Btn>
        <NumberField label="방전 목표 (mV/셀)" value={dischargeMv} onChange={setDischargeMv} />
        <Btn disabled={busy} onClick={() => send("방전", { command: "discharge", target_mv: target(dischargeMv, 400) },
          { confirm: "방전을 실행할까요?" })}>
          방전
        </Btn>
      </Section>

      <Section title="특정 고장 재현" hint="충전 후 선택한 고장을 그 셀에 바로 일으킨다 (시연모드는 무작위, 이쪽은 지정). 끝나면 대기로 돌아간다.">
        <label className="text-xs text-slate-600 flex flex-col gap-1">
          고장 종류
          <select value={kind} onChange={(e) => setKind(e.target.value)}
            className="border border-slate-300 rounded px-2 py-1.5 text-sm text-slate-800">
            {FAULTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-600 flex flex-col gap-1">
          셀
          <select value={cell} onChange={(e) => setCell(Number(e.target.value))}
            className="border border-slate-300 rounded px-2 py-1.5 text-sm text-slate-800">
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>Cell {n}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-700 flex items-center gap-2 pb-2">
          <input type="checkbox" checked={aiCutoff} onChange={(e) => setAiCutoff(e.target.checked)} />
          AI 가 검출하면 즉시 차단
        </label>
        <Btn tone="danger" disabled={busy} onClick={() => send("고장 재현", { command: "inject", kind, cell, ai_cutoff: aiCutoff },
          { confirm: `Cell ${cell} 에 ${FAULTS.find((f) => f.id === kind).label} 고장을 일으킵니다. 실행할까요?` })}>
          고장 재현
        </Btn>
      </Section>

      <Section title="이력 초기화" hint="차단(TRIP) 기록과 일시정지를 지우고, 펌웨어에 차단이 걸려 있으면 해제(RESET)한다. 차단이 반복돼 실험이 멈춘 뒤 다시 시작할 때 쓴다.">
        <Btn tone="light" disabled={busy} onClick={() => send("이력 초기화", { command: "reset_history" },
          { confirm: "차단 이력과 일시정지를 초기화할까요?" })}>
          이력 초기화
        </Btn>
      </Section>

      <section className="bg-white rounded border border-slate-200 p-4">
        <h2 className="font-semibold text-slate-800">엣지 처리 결과 (최근 30분)</h2>
        {acks.length === 0 ? (
          <p className="text-sm text-slate-500 mt-2">아직 없습니다.</p>
        ) : (
          <ul className="mt-2 text-sm text-slate-700 flex flex-col gap-1">
            {acks.map((a) => (
              <li key={a.received_at} className="flex gap-3">
                <span className="text-slate-400 tabular-nums">{new Date(a.received_at).toLocaleTimeString("ko-KR")}</span>
                <span className={a.ok === false ? "text-red-600" : "text-emerald-700"}>{a.ok === false ? "거부" : "처리"}</span>
                <span>{a.message}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
