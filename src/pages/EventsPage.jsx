import { useMemo, useState } from "react";
import { getEvents, getTimeline } from "../api/cells";
import { usePolling } from "../hooks/usePolling";
import { formatKstDateTime } from "../components/chartScale";
import { CHAIN_STEPS, groupFaultInjections } from "../hooks/faultEvents";

// 명세서 2.2 event_type
const EVENT_LABEL = {
  REQUESTED: "주입 요청",
  COMMANDED: "명령 전달",
  APPLIED: "주입 적용",
  OBSERVABLE: "증상 관측",
  RELEASED: "주입 해제",
  TRIPPED: "보호 차단 (TRIPPED)",
  RESET: "리셋",
  BOOT: "부팅",
  FAULT_REJECTED: "주입 거부",
};
const TIMELINE_CAP = 200;   // 엣지 AI 판정이 많이 쌓인 run 에서도 목록이 무거워지지 않게 최근 것만
const EVENTS_LIMIT = 1000;  // Gateway limit 최대값

const cellText = (c) => (c == null ? "팩 전체" : `셀 ${c}`);

export default function EventsPage({ deviceId, runId }) {
  return (
    <div className="p-6 grid grid-cols-2 gap-6 items-start">
      <RunTimeline runId={runId} />
      <FaultHistory deviceId={deviceId} />
    </div>
  );
}

/** 이벤트 타임라인 — 명세서 7장, GET /runs/{id}/timeline. TRIPPED 강조 */
function RunTimeline({ runId }) {
  const [showAi, setShowAi] = useState(true);
  const { data, error, loading } = usePolling(() => getTimeline(runId), [runId], 10000);

  const items = useMemo(() => {
    const all = data?.items ?? [];
    const shown = showAi ? all : all.filter((it) => it.type === "event");
    return shown.slice(-TIMELINE_CAP).reverse();   // 최신이 위
  }, [data, showAi]);
  const total = data?.items?.length ?? 0;
  const aiCount = data?.items?.filter((it) => it.type !== "event").length ?? 0;

  return (
    <section className="bg-white rounded p-4">
      <div className="flex items-center gap-2 mb-3">
        <h2 className="text-sm font-semibold text-slate-700">이벤트 타임라인 — {runId}</h2>
        <label className="ml-auto text-xs text-slate-600 flex items-center gap-1">
          <input type="checkbox" checked={showAi} onChange={(e) => setShowAi(e.target.checked)} />
          AI 판정 포함 ({aiCount})
        </label>
      </div>
      {error && <p className="text-xs text-red-600 mb-2">타임라인을 불러오지 못했습니다: {error}</p>}
      {loading ? (
        <p className="text-sm text-slate-400 py-8 text-center">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-slate-400 py-8 text-center">이 실험에 기록된 이벤트가 없습니다</p>
      ) : (
        <>
          {total > TIMELINE_CAP && (
            <p className="text-xs text-slate-400 mb-2">전체 {total}건 중 최근 {TIMELINE_CAP}건</p>
          )}
          <ol className="space-y-1 max-h-[70vh] overflow-y-auto">
            {items.map((it) => <TimelineRow key={`${it.type}:${it.id}`} item={it} />)}
          </ol>
        </>
      )}
    </section>
  );
}

function TimelineRow({ item }) {
  const { type, at, data: d } = item;
  let text;
  let cls = "border-slate-200";
  let badge = { text: "이벤트", cls: "bg-slate-100 text-slate-600" };

  if (type === "event") {
    text = `${EVENT_LABEL[d.event_type] ?? d.event_type}`
      + `${d.fault_type && d.fault_type !== "NONE" ? ` · ${d.fault_type}` : ""} · ${cellText(d.cell_id)}`;
    if (d.event_type === "TRIPPED") {
      cls = "border-red-500 bg-red-50 font-semibold text-red-800";
      badge = { text: "보호", cls: "bg-red-600 text-white" };
    } else if (d.event_type === "FAULT_REJECTED") {
      cls = "border-amber-400";
    }
  } else if (type === "ai_prediction") {
    badge = { text: "엣지 AI", cls: "bg-indigo-100 text-indigo-700" };
    const score = typeof d.anomaly_score === "number" ? ` (점수 ${d.anomaly_score.toFixed(3)})` : "";
    text = `${d.is_anomaly ? "이상 판정" : "정상 판정"}${score}`
      + `${d.predicted_fault_type ? ` · 추정 ${d.predicted_fault_type}` : ""}`
      + ` · ${d.model_name ?? ""} ${d.model_version ?? ""}`.trimEnd();
    if (d.is_anomaly) cls = "border-indigo-400";
  } else if (type === "ai_result") {
    badge = { text: "서버 AI", cls: "bg-violet-100 text-violet-700" };
    const kind = d.payload?.results?.kind;
    text = `${kind ? `${kind} 분석 결과` : "분석 결과"} · ${d.model_version ?? ""}`;
  } else {
    text = type;
  }

  return (
    <li className={`flex items-center gap-2 text-sm border-l-4 pl-2 py-1 ${cls}`} data-timeline-type={type}
      data-event-type={type === "event" ? d.event_type : undefined}>
      <span className="text-xs text-slate-400 tabular-nums w-28 shrink-0">{formatKstDateTime(at)}</span>
      <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${badge.cls}`}>{badge.text}</span>
      <span className="truncate">{text}</span>
    </li>
  );
}

/** 고장 주입 이력 — 명세서 7장, GET /events (장비 전체, 여러 run) */
function FaultHistory({ deviceId }) {
  const [fault, setFault] = useState("");
  const { data, error, loading } = usePolling(
    () => getEvents({ device_id: deviceId, limit: EVENTS_LIMIT, ...(fault ? { fault_type: fault } : {}) }),
    [deviceId, fault],
    10000,
  );
  const rows = useMemo(() => groupFaultInjections(data?.items ?? []), [data]);

  return (
    <section className="bg-white rounded p-4">
      <div className="flex items-center gap-2 mb-3">
        <h2 className="text-sm font-semibold text-slate-700">고장 주입 이력 — {deviceId}</h2>
        <select value={fault} onChange={(e) => setFault(e.target.value)} className="ml-auto border rounded px-2 py-0.5 text-xs">
          <option value="">모든 고장</option>
          {["ESR", "LEAK", "HEAT", "SENSOR", "UART", "I2C"].map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      </div>
      {error && <p className="text-xs text-red-600 mb-2">이벤트를 불러오지 못했습니다: {error}</p>}
      {data?.has_more && (
        <p className="text-xs text-slate-400 mb-2">전체 {data.total}건 중 최근 {EVENTS_LIMIT}건으로 묶었습니다</p>
      )}
      {loading ? (
        <p className="text-sm text-slate-400 py-8 text-center">불러오는 중…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-400 py-8 text-center">기록된 이벤트가 없습니다</p>
      ) : (
        <ul className="space-y-2 max-h-[70vh] overflow-y-auto">
          {rows.map((r) => (r.kind === "chain"
            ? <ChainRow key={`c${r.at}${r.fault_type}${r.cell_id}`} chain={r} />
            : <SingleRow key={r.event.event_id} event={r.event} />))}
        </ul>
      )}
    </section>
  );
}

function ChainRow({ chain }) {
  const rejected = chain.steps.FAULT_REJECTED;
  const done = chain.steps.RELEASED || rejected;
  return (
    <li className="border border-slate-200 rounded p-2" data-fault-chain={chain.fault_type}>
      <div className="flex items-center gap-2 text-sm">
        <span className="font-semibold">{chain.fault_type}</span>
        <span className="text-slate-600">{cellText(chain.cell_id)}</span>
        <span className="text-xs text-slate-400 tabular-nums">{formatKstDateTime(chain.at)}</span>
        <span className={`ml-auto text-xs px-2 py-0.5 rounded-full ${
          rejected ? "bg-amber-100 text-amber-800" : done ? "bg-slate-100 text-slate-600" : "bg-blue-100 text-blue-700"}`}>
          {rejected ? "거부됨" : done ? "종료" : "진행 중"}
        </span>
      </div>
      <ol className="flex gap-1 mt-2">
        {CHAIN_STEPS.map((step) => {
          const at = chain.steps[step];
          return (
            <li key={step} title={at ? `${formatKstDateTime(at)} KST` : "기록 없음"}
              className={`flex-1 text-center text-[11px] px-1 py-0.5 rounded ${
                at ? "bg-green-100 text-green-800" : "bg-slate-50 text-slate-300"}`}>
              {step}
            </li>
          );
        })}
      </ol>
    </li>
  );
}

function SingleRow({ event: e }) {
  const tripped = e.event_type === "TRIPPED";
  return (
    <li className={`flex items-center gap-2 text-sm rounded p-2 ${
      tripped ? "bg-red-50 border border-red-500 text-red-800 font-semibold" : "border border-slate-100 text-slate-600"}`}>
      <span>{EVENT_LABEL[e.event_type] ?? e.event_type}</span>
      {e.fault_type && e.fault_type !== "NONE" && <span>{e.fault_type}</span>}
      <span className="text-xs">{cellText(e.cell_id)}</span>
      <span className="ml-auto text-xs text-slate-400 tabular-nums font-normal">{formatKstDateTime(e.occurred_at)}</span>
    </li>
  );
}
