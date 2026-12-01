import { useEffect, useMemo, useState } from "react";
import { getAiEvents } from "../api/ai";
import { FAULT_LABELS, MATCH_LABELS, MODEL_LABELS, classifyEvent, scoreText, timeText } from "../hooks/aiEvents";

const DAY_MS = 24 * 3600 * 1000;

const KIND_BADGE = {
  cutoff: "bg-red-600 text-white",
  trip: "bg-red-100 text-red-700",
  detect: "bg-amber-100 text-amber-800",
};
const KIND_TEXT = { cutoff: "AI 차단", trip: "펌웨어 차단", detect: "AI 탐지" };
const MATCH_COLOR = { injected: "text-green-700", balance: "text-slate-400", none: "text-red-700" };

// AI 판정 결과 — 엣지 AI 의 탐지(OBSERVABLE)와 AI 차단(TRIPPED/AI_CUTOFF) 이력.
// liveCount: 실시간 알림이 늘면 목록을 다시 불러온다
export default function AiPage({ deviceId, liveCount }) {
  const [items, setItems] = useState(null);
  const [loadedAt, setLoadedAt] = useState(0);   // 24시간 통계 기준 시각 (렌더 중에 Date.now() 를 부르지 않는다)
  const [error, setError] = useState(null);
  const [hideBalance, setHideBalance] = useState(true);
  const [kind, setKind] = useState("all");

  useEffect(() => {
    let cancelled = false;
    getAiEvents(deviceId, { limit: 300 })
      .then((res) => {
        if (cancelled) return;
        setItems((res.data?.items ?? []).map((it) => classifyEvent(it.payload ?? it)).filter(Boolean));
        setLoadedAt(Date.now());
        setError(null);
      })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [deviceId, liveCount]);

  const stats = useMemo(() => {
    const day = (items ?? []).filter((a) => loadedAt - Date.parse(a.at) < DAY_MS);
    const detects = day.filter((a) => a.kind === "detect" && a.match !== "balance");
    const cutoffs = day.filter((a) => a.kind === "cutoff");
    const lat = cutoffs.map((a) => a.details.detect_latency_s).filter((v) => v != null);
    return {
      detects: detects.length,
      injected: detects.filter((a) => a.match === "injected").length,
      cutoffs: cutoffs.length,
      trips: day.filter((a) => a.kind === "trip").length,
      latency: lat.length ? (lat.reduce((s, v) => s + v, 0) / lat.length).toFixed(1) : null,
    };
  }, [items, loadedAt]);

  const lastCut = useMemo(() => (items ?? []).find((a) => a.kind === "cutoff"), [items]);

  const shown = useMemo(() => (items ?? []).filter((a) =>
    (!hideBalance || a.match !== "balance") && (kind === "all" || a.kind === kind)), [items, hideBalance, kind]);

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold text-slate-800">AI 판정 결과</h1>
        <span className="text-xs text-slate-500">엣지(Raspberry Pi)에서 실시간으로 돌아가는 AI 모델의 탐지·차단 기록</span>
      </div>

      {error && <p className="text-sm text-red-600">불러오지 못했습니다: {error}</p>}

      <div className="grid grid-cols-4 gap-4">
        <Kpi label="AI 고장 탐지 (24시간)" value={stats.detects} sub={`주입한 고장과 일치 ${stats.injected}건`} />
        <Kpi label="AI 판정 배터리 차단 (24시간)" value={stats.cutoffs} tone="red" />
        <Kpi label="평균 탐지 시간 (차단 건)" value={stats.latency != null ? `${stats.latency} s` : "--"} sub="고장 주입 → AI 탐지" />
        <Kpi label="펌웨어 보호 차단 (24시간)" value={stats.trips} sub="AI 와 별개인 Nano 안전 한계" />
      </div>

      {lastCut && (
        <section className="bg-white rounded border-l-4 border-red-600 p-4">
          <div className="text-sm font-semibold text-red-700">최근 AI 차단 — {timeText(lastCut.at)}</div>
          <div className="grid grid-cols-4 gap-3 mt-2 text-sm">
            <Field k="판정" v={`Cell ${lastCut.cell} ${FAULT_LABELS[lastCut.faultType] ?? lastCut.faultType}`} />
            <Field k="모델" v={`${MODEL_LABELS[lastCut.model] ?? lastCut.model ?? "--"} ${lastCut.version ?? ""}`} />
            <Field k="주입한 고장" v={lastCut.details.injected
              ? `Cell ${lastCut.details.injected.cell} ${FAULT_LABELS[lastCut.details.injected.type] ?? lastCut.details.injected.type}`
              : "없음 (실제 이상)"} />
            <Field k="주입→탐지 / 탐지→차단" v={`${lastCut.details.detect_latency_s ?? "--"} s / ${lastCut.details.cutoff_latency_s ?? "--"} s`} />
          </div>
          <div className="text-xs text-slate-500 mt-2">{scoreText(lastCut.scores)} · {MATCH_LABELS[lastCut.match] ?? ""}</div>
        </section>
      )}

      <section className="bg-white rounded p-4">
        <div className="flex items-center gap-4 mb-3 text-sm">
          <span className="font-semibold text-slate-700">판정 이력</span>
          {["all", "detect", "cutoff", "trip"].map((k) => (
            <label key={k} className="flex items-center gap-1 text-slate-600">
              <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
              {k === "all" ? "전체" : KIND_TEXT[k]}
            </label>
          ))}
          <label className="flex items-center gap-1 text-slate-600 ml-auto">
            <input type="checkbox" checked={hideBalance} onChange={(e) => setHideBalance(e.target.checked)} />
            밸런싱 방전 신호 숨기기
          </label>
        </div>
        {items == null ? (
          <p className="text-sm text-slate-400 py-6 text-center">불러오는 중…</p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-slate-400 py-6 text-center">기록이 없습니다</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b">
                <th className="py-2">시각</th><th>구분</th><th>셀</th><th>고장 종류</th><th>모델</th>
                <th>점수</th><th>실제 상황</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => (
                <tr key={a.id} className="border-b border-slate-100">
                  <td className="py-1.5 whitespace-nowrap text-slate-600">{timeText(a.at)}</td>
                  <td><span className={`text-xs px-2 py-0.5 rounded ${KIND_BADGE[a.kind]}`}>{KIND_TEXT[a.kind]}</span></td>
                  <td>{a.cell ?? "--"}</td>
                  <td>{a.kind === "trip" ? (a.details.reason ?? "--") : (FAULT_LABELS[a.faultType] ?? a.faultType)}</td>
                  <td className="text-slate-600">{a.model ? `${MODEL_LABELS[a.model] ?? a.model} ${a.version ?? ""}` : "--"}</td>
                  <td className="text-slate-600">{scoreText(a.scores) || "--"}</td>
                  <td className={MATCH_COLOR[a.match] ?? "text-slate-500"}>{MATCH_LABELS[a.match] ?? "--"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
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
