import { useEffect, useMemo, useState } from "react";
import { getAiEvents, getAiPredictions } from "../api/ai";
import { connectLive } from "../api/liveSocket";
import { errorText } from "../hooks/usePolling";
import {
  FAULT_LABELS, GATEWAY_MODELS, MATCH_LABELS, STAGE_LABELS, classifyEvent, modelLabel, normalizePrediction,
  scoreText, shortVersion, timeText,
} from "../hooks/aiEvents";
import { REALTIME_MODE } from "../hooks/useRealtimeTelemetry";

const DAY_MS = 24 * 3600 * 1000;
const MAX_ROWS = 500;
const POLL_MS = 10000;   // VITE_WS_MODE=poll 일 때만

const MATCH_COLOR = { injected: "text-green-700", balance: "text-slate-400", none: "text-red-700" };

// AI 판정 결과 (명세 5.4) — 엣지 AI ②③(및 부하 ESR) 판정 이력.
// - 판정: GET /devices/{id}/ai-predictions + WS 토픽 ai (type "ai_prediction") 로 실시간 추가
// - 보호 동작: fault_event TRIPPED(cause=AI_CUTOFF) — 차단은 지금처럼 이벤트로 온다. 펌웨어 보호 차단도 같이
// - 화면 알림(토스트·플래시)은 App 의 useFaultAlerts(fault_event) 만 띄운다. 이 화면은 알림을 띄우지 않는다(중복 방지)
// liveCount: 실시간 알림 수가 늘면 차단 기록을 다시 불러온다
export default function AiPage({ deviceId, liveCount }) {
  const [preds, setPreds] = useState(null);     // normalizePrediction[] 최신이 앞
  const [predError, setPredError] = useState(null);
  const [events, setEvents] = useState(null);   // classifyEvent[] (cutoff·trip·구형 detect)
  const [eventError, setEventError] = useState(null);
  const [loadedAt, setLoadedAt] = useState(0);  // 24시간 통계 기준 시각 (렌더 중에 Date.now() 를 부르지 않는다)
  const [live, setLive] = useState(null);       // WS 연결 상태 true/false (poll 모드면 null)
  const [model, setModel] = useState("all");
  const [anomalyOnly, setAnomalyOnly] = useState(false);
  const [hideBalance, setHideBalance] = useState(true);

  // 판정 이력 + 실시간
  useEffect(() => {
    if (!deviceId) return undefined;
    let cancelled = false;
    const load = () => getAiPredictions(deviceId, { limit: 300 })
      .then((res) => {
        if (cancelled) return;
        const fresh = (res.data?.items ?? []).map(normalizePrediction).filter(Boolean);
        setPreds((prev) => mergePreds(fresh, prev ?? []));
        setPredError(null);
        setLoadedAt(Date.now());
      })
      .catch((e) => {
        if (cancelled) return;
        setPredError(e.status === 404 && e.code !== "DEVICE_NOT_FOUND"
          ? "Gateway 에 AI 판정 API(GET /devices/{id}/ai-predictions)가 없습니다 — Gateway 업데이트 필요"
          : errorText(e));
        setPreds((prev) => prev ?? []);
      });
    load();

    if (REALTIME_MODE === "poll") {
      const timer = setInterval(load, POLL_MS);
      return () => { cancelled = true; clearInterval(timer); };
    }
    const stop = connectLive({
      topics: ["ai"],
      filter: { device_id: deviceId },
      onOpen: ({ reconnected }) => { setLive(true); if (reconnected) load(); },   // 끊긴 동안 놓친 판정
      onClose: () => setLive(false),
      onMessage: (msg) => {
        if (msg.type !== "ai_prediction") return;   // ai_result(서버 ④⑤⑥)는 열화·수명 화면이 본다
        const p = normalizePrediction(msg.data);
        if (p?.id) setPreds((prev) => mergePreds([p], prev ?? []));
      },
    });
    return () => { cancelled = true; stop(); };
  }, [deviceId]);

  // 차단 기록 (fault_event). 구형 엣지의 탐지(OBSERVABLE/edge_ai)도 같이 받아 판정이 없을 때만 보여 준다
  useEffect(() => {
    if (!deviceId) return undefined;
    let cancelled = false;
    getAiEvents(deviceId, { limit: 300 })
      .then((res) => {
        if (cancelled) return;
        setEvents((res.data?.items ?? []).map((it) => classifyEvent(it.payload ?? it)).filter(Boolean));
        setEventError(null);
        setLoadedAt(Date.now());
      })
      .catch((e) => { if (!cancelled) { setEventError(errorText(e)); setEvents((prev) => prev ?? []); } });
    return () => { cancelled = true; };
  }, [deviceId, liveCount]);

  const cutoffs = useMemo(() => (events ?? []).filter((a) => a.kind === "cutoff" || a.kind === "trip"), [events]);
  const legacyDetects = useMemo(() => (events ?? []).filter((a) => a.kind === "detect"), [events]);
  const lastCut = cutoffs.find((a) => a.kind === "cutoff");

  const stats = useMemo(() => {
    const inDay = (at) => loadedAt - Date.parse(at) < DAY_MS;
    const day = (preds ?? []).filter((p) => inDay(p.at));
    const detected = day.filter((p) => p.isAnomaly && p.event !== "cleared" && p.match !== "balance");
    const dayCuts = cutoffs.filter((a) => inDay(a.at));
    const lat = dayCuts.filter((a) => a.kind === "cutoff").map((a) => a.details.detect_latency_s).filter((v) => v != null);
    return {
      total: day.length,
      detected: detected.length,
      injected: detected.filter((p) => p.match === "injected").length,
      protection: day.filter((p) => p.protection).length,
      cutoffs: dayCuts.filter((a) => a.kind === "cutoff").length,
      trips: dayCuts.filter((a) => a.kind === "trip").length,
      latency: lat.length ? (lat.reduce((s, v) => s + v, 0) / lat.length).toFixed(1) : null,
    };
  }, [preds, cutoffs, loadedAt]);

  // 모델별 마지막 판정 (지금 어떤 상태인지)
  const latestByModel = useMemo(() => {
    const out = {};
    for (const p of preds ?? []) if (p.model && !out[p.model]) out[p.model] = p;
    return out;
  }, [preds]);
  const modelNames = useMemo(() => {
    const extra = Object.keys(latestByModel).filter((m) => !GATEWAY_MODELS.includes(m));
    return [...GATEWAY_MODELS, ...extra];
  }, [latestByModel]);

  const shown = useMemo(() => (preds ?? []).filter((p) =>
    (model === "all" || p.model === model)
    && (!anomalyOnly || p.isAnomaly)
    && (!hideBalance || p.match !== "balance")), [preds, model, anomalyOnly, hideBalance]);

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="text-2xl font-bold text-slate-800">AI 판정 결과</h1>
        <span className="text-xs text-slate-500">엣지(Raspberry Pi)에서 돌아가는 AI 모델의 판정(ai_prediction_v1)과 AI 차단 기록</span>
        <span className={`text-xs px-2 py-0.5 rounded-full ml-auto ${
          live == null ? "bg-slate-100 text-slate-600" : live ? "bg-green-100 text-green-700" : "bg-slate-200 text-slate-600"}`}>
          {live == null ? (REALTIME_MODE === "poll" ? `REST 폴링 (${POLL_MS / 1000}초)` : "실시간 연결 중…") : live ? "실시간(ai) 연결됨" : "실시간 끊김 — 재연결 중"}
        </span>
      </div>

      {predError && <p role="alert" className="text-sm text-red-600">AI 판정 이력을 불러오지 못했습니다: {predError}</p>}
      {eventError && <p role="alert" className="text-sm text-red-600">차단 기록을 불러오지 못했습니다: {eventError}</p>}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Kpi label="AI 판정 (24시간)" value={stats.total} sub={`탐지 ${stats.detected}건 · 주입 일치 ${stats.injected}건`} />
        <Kpi label="보호 동작 요청 (24시간)" value={stats.protection} sub="protection_requested" />
        <Kpi label="AI 판정 배터리 차단 (24시간)" value={stats.cutoffs} tone="red" />
        <Kpi label="평균 탐지 시간 (차단 건)" value={stats.latency != null ? `${stats.latency} s` : "--"} sub="고장 주입 → AI 탐지" />
        <Kpi label="펌웨어 보호 차단 (24시간)" value={stats.trips} sub="AI 와 별개인 Nano 안전 한계" />
      </div>

      {/* 모델별 지금 상태 */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {modelNames.map((m) => {
          const p = latestByModel[m];
          const on = p && p.isAnomaly && p.event !== "cleared";
          return (
            <div key={m} className={`bg-white rounded p-4 border-l-4 ${!p ? "border-slate-200" : on ? "border-amber-500" : "border-green-500"}`}>
              <div className="text-sm font-semibold text-slate-700">{modelLabel(m)}</div>
              {!p ? (
                <div className="text-xs text-slate-400 mt-1">판정 기록 없음</div>
              ) : (
                <>
                  <div className={`text-lg font-bold mt-1 ${on ? "text-amber-700" : "text-green-700"}`}>
                    {on ? `이상 — ${p.cell ? `Cell ${p.cell} ` : ""}${FAULT_LABELS[p.faultType] ?? p.faultType ?? ""}` : p.event === "cleared" ? "해제됨" : "정상"}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    {shortVersion(p.version, m) ?? "--"} · 점수 {fmtScore(p.score)} · {timeText(p.at)}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </section>

      {lastCut && (
        <section className="bg-white rounded border-l-4 border-red-600 p-4">
          <div className="text-sm font-semibold text-red-700">최근 AI 차단 — {timeText(lastCut.at)}</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-2 text-sm">
            <Field k="판정" v={`Cell ${lastCut.cell ?? "--"} ${FAULT_LABELS[lastCut.faultType] ?? lastCut.faultType ?? ""}`} />
            <Field k="모델" v={`${modelLabel(lastCut.model)} ${lastCut.version ?? ""}`} />
            <Field k="주입한 고장" v={lastCut.details.injected
              ? `Cell ${lastCut.details.injected.cell} ${FAULT_LABELS[lastCut.details.injected.type] ?? lastCut.details.injected.type}`
              : "없음 (실제 이상)"} />
            <Field k="주입→탐지 / 탐지→차단" v={`${lastCut.details.detect_latency_s ?? "--"} s / ${lastCut.details.cutoff_latency_s ?? "--"} s`} />
          </div>
          <div className="text-xs text-slate-500 mt-2">{scoreText(lastCut.scores)} · {MATCH_LABELS[lastCut.match] ?? ""}</div>
        </section>
      )}

      <section className="bg-white rounded p-4">
        <div className="flex items-center gap-4 mb-3 text-sm flex-wrap">
          <span className="font-semibold text-slate-700">판정 이력</span>
          <select value={model} onChange={(e) => setModel(e.target.value)} className="border border-slate-300 rounded px-2 py-1 text-sm">
            <option value="all">모든 모델</option>
            {modelNames.map((m) => <option key={m} value={m}>{modelLabel(m)} ({m})</option>)}
          </select>
          <label className="flex items-center gap-1 text-slate-600">
            <input type="checkbox" checked={anomalyOnly} onChange={(e) => setAnomalyOnly(e.target.checked)} />
            이상 판정만
          </label>
          <label className="flex items-center gap-1 text-slate-600">
            <input type="checkbox" checked={hideBalance} onChange={(e) => setHideBalance(e.target.checked)} />
            밸런싱 방전 신호 숨기기
          </label>
          <span className="ml-auto text-xs text-slate-400">{shown.length}건{preds?.length >= MAX_ROWS ? ` (최근 ${MAX_ROWS}건까지)` : ""}</span>
        </div>
        {preds == null ? (
          <p className="text-sm text-slate-400 py-6 text-center">불러오는 중…</p>
        ) : preds.length === 0 ? (
          <div className="text-sm text-slate-500 py-6 text-center">
            엣지가 아직 AI 판정(ai_prediction_v1)을 보내지 않았습니다.
            {legacyDetects.length > 0 && <> 아래는 이전 형식(fault_event OBSERVABLE)으로 받은 탐지 기록입니다.</>}
          </div>
        ) : shown.length === 0 ? (
          <p className="text-sm text-slate-400 py-6 text-center">조건에 맞는 판정이 없습니다</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b">
                  <th className="py-2">시각</th><th>결과</th><th>모델 · 버전</th><th>단계</th><th>셀</th><th>고장 종류</th>
                  <th>점수</th><th>실제 상황</th><th>보호 요청</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id} className="border-b border-slate-100">
                    <td className="py-1.5 whitespace-nowrap text-slate-600">{timeText(p.at)}</td>
                    <td><ResultBadge p={p} /></td>
                    <td className="text-slate-600" title={p.version ?? ""}>{modelLabel(p.model)} {shortVersion(p.version, p.model) ?? ""}</td>
                    <td className="text-slate-600">{STAGE_LABELS[p.stage] ?? p.stage ?? "--"}</td>
                    <td>{p.cell ?? "--"}</td>
                    <td>{p.faultType && p.faultType !== "NONE" ? (FAULT_LABELS[p.faultType] || p.faultType) : "--"}</td>
                    <td className="text-slate-600">
                      {fmtScore(p.score)}
                      {p.probability != null && <span className="text-xs text-slate-400"> · 확률 {(p.probability * 100).toFixed(1)}%</span>}
                    </td>
                    <td className={p.isAnomaly ? (MATCH_COLOR[p.match] ?? "text-slate-500") : "text-slate-400"}>{p.isAnomaly ? (MATCH_LABELS[p.match] ?? "--") : "--"}</td>
                    <td>{p.protection ? <span className="text-xs px-2 py-0.5 rounded bg-red-100 text-red-700">요청</span> : "--"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {preds?.length === 0 && legacyDetects.length > 0 && <LegacyTable rows={legacyDetects.filter((a) => !hideBalance || a.match !== "balance")} />}
      </section>

      <section className="bg-white rounded p-4">
        <div className="text-sm font-semibold text-slate-700 mb-2">차단 기록 (fault_event TRIPPED)</div>
        {events == null ? (
          <p className="text-sm text-slate-400 py-4 text-center">불러오는 중…</p>
        ) : cutoffs.length === 0 ? (
          <p className="text-sm text-slate-400 py-4 text-center">차단 기록이 없습니다</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b">
                <th className="py-2">시각</th><th>구분</th><th>셀</th><th>원인</th><th>모델</th><th>점수</th>
              </tr>
            </thead>
            <tbody>
              {cutoffs.map((a) => (
                <tr key={a.id} className="border-b border-slate-100">
                  <td className="py-1.5 whitespace-nowrap text-slate-600">{timeText(a.at)}</td>
                  <td>
                    <span className={`text-xs px-2 py-0.5 rounded ${a.kind === "cutoff" ? "bg-red-600 text-white" : "bg-red-100 text-red-700"}`}>
                      {a.kind === "cutoff" ? "AI 차단" : "펌웨어 차단"}
                    </span>
                  </td>
                  <td>{a.cell ?? "--"}</td>
                  <td>{a.kind === "trip" ? (a.details.reason ?? "--") : (FAULT_LABELS[a.faultType] ?? a.faultType)}</td>
                  <td className="text-slate-600">{a.model ? `${modelLabel(a.model)} ${a.version ?? ""}` : "--"}</td>
                  <td className="text-slate-600">{scoreText(a.scores) || "--"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

/** 새 판정을 앞에 합친다 (prediction_id 로 중복 제거, 최신순) */
function mergePreds(fresh, prev) {
  const seen = new Set();
  const out = [];
  for (const p of [...fresh, ...prev]) {
    if (!p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return out.slice(0, MAX_ROWS);
}

const fmtScore = (v) => (Number.isFinite(Number(v)) && v != null ? Number(v).toFixed(3) : "--");

function ResultBadge({ p }) {
  if (p.event === "cleared") return <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">해제</span>;
  if (p.isAnomaly) return <span className="text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-800">탐지</span>;
  return <span className="text-xs px-2 py-0.5 rounded bg-green-100 text-green-700">정상</span>;
}

function LegacyTable({ rows }) {
  return (
    <table className="w-full text-sm mt-2">
      <thead>
        <tr className="text-left text-xs text-slate-500 border-b">
          <th className="py-2">시각</th><th>셀</th><th>고장 종류</th><th>모델</th><th>점수</th><th>실제 상황</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id} className="border-b border-slate-100">
            <td className="py-1.5 whitespace-nowrap text-slate-600">{timeText(a.at)}</td>
            <td>{a.cell ?? "--"}</td>
            <td>{FAULT_LABELS[a.faultType] ?? a.faultType}</td>
            <td className="text-slate-600">{a.model ? `${modelLabel(a.model)} ${a.version ?? ""}` : "--"}</td>
            <td className="text-slate-600">{scoreText(a.scores) || "--"}</td>
            <td className={MATCH_COLOR[a.match] ?? "text-slate-500"}>{MATCH_LABELS[a.match] ?? "--"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Kpi({ label, value, sub, tone }) {
  return (
    <div className={`bg-white rounded p-4 ${tone === "red" ? "border-l-4 border-red-600" : ""}`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-2xl font-bold text-slate-800 mt-1">{value}</div>
      {sub && <div className="text-xs text-slate-400 mt-1">{sub}</div>}
    </div>
  );
}

function Field({ k, v }) {
  return (
    <div>
      <div className="text-xs text-slate-500">{k}</div>
      <div className="font-medium text-slate-800">{v}</div>
    </div>
  );
}
