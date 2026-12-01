import { useMemo, useState } from "react";
import { getDeviceHealthReports, getEvents, getHealthReport, getRunHealthReports, getTimeline } from "../api/cells";
import { usePolling } from "../hooks/usePolling";
import { formatKstDateTime } from "../components/chartScale";
import { CHAIN_STEPS, groupFaultInjections } from "../hooks/faultEvents";
import { FAULT_LABELS, STAGE_LABELS, modelLabel, normalizePrediction } from "../hooks/aiEvents";

// 명세서 2.2 event_type (Gateway /events 가 받는 값과 같다)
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
const FAULT_TYPES = ["ESR", "LEAK", "HEAT", "SENSOR", "UART", "I2C"];
const PAGE = 200;           // 타임라인은 한 번에 200건씩 더 보기 (전체는 Gateway 가 한 번에 준다)
const EVENTS_LIMIT = 1000;  // Gateway limit 최대값

// 타임라인 종류 필터 — 항목 type(event | ai_prediction | ai_result) + TRIPPED 만 따로
const KINDS = [
  { key: "all", label: "전체", test: () => true },
  { key: "event", label: "고장·보호 이벤트", test: (it) => it.type === "event" },
  { key: "trip", label: "보호 차단", test: (it) => it.type === "event" && it.data?.event_type === "TRIPPED" },
  { key: "ai_prediction", label: "엣지 AI 판정", test: (it) => it.type === "ai_prediction" },
  { key: "ai_anomaly", label: "엣지 AI 이상만", test: (it) => it.type === "ai_prediction" && it.data?.is_anomaly },
  { key: "ai_result", label: "서버 AI 결과", test: (it) => it.type === "ai_result" },
];

const cellText = (c) => (c == null ? "팩 전체" : `셀 ${c}`);

// 이벤트 — 실험 타임라인(모든 이벤트·AI 판정), 장비 전체 고장 주입 이력, 자가진단 결과
export default function EventsPage({ deviceId, runId }) {
  return (
    <div className="p-6 space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <RunTimeline runId={runId} />
        <FaultHistory deviceId={deviceId} />
      </div>
      <SelfTestSection deviceId={deviceId} runId={runId} />
    </div>
  );
}

/** 실험 타임라인 — GET /runs/{id}/timeline (이벤트 + 엣지 AI + 서버 AI 전체). 종류·이벤트 유형으로 거른다 */
function RunTimeline({ runId }) {
  const [kind, setKind] = useState("all");
  const [eventType, setEventType] = useState("");
  const [shown, setShown] = useState(PAGE);
  const { data, error, loading } = usePolling(runId ? () => getTimeline(runId) : null, [runId], 10000);

  const all = useMemo(() => data?.items ?? [], [data]);
  const counts = useMemo(() => Object.fromEntries(KINDS.map((k) => [k.key, all.filter(k.test).length])), [all]);
  const filtered = useMemo(() => {
    const test = KINDS.find((k) => k.key === kind)?.test ?? (() => true);
    return all
      .filter(test)
      .filter((it) => !eventType || (it.type === "event" && it.data?.event_type === eventType))
      .reverse();   // 최신이 위
  }, [all, kind, eventType]);
  const items = filtered.slice(0, shown);

  return (
    <section className="bg-white rounded p-4">
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <h2 className="text-sm font-semibold text-slate-700">실험 타임라인 — {runId ?? "--"}</h2>
        <select value={eventType} onChange={(e) => { setEventType(e.target.value); setShown(PAGE); }}
          className="ml-auto border rounded px-2 py-0.5 text-xs" aria-label="이벤트 유형">
          <option value="">모든 이벤트 유형</option>
          {Object.entries(EVENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap gap-1 mb-3" role="group" aria-label="타임라인 종류">
        {KINDS.map((k) => (
          <button key={k.key} type="button" onClick={() => { setKind(k.key); setShown(PAGE); }}
            className={`text-xs px-2 py-0.5 rounded-full border ${
              kind === k.key ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-300 hover:bg-slate-50"}`}>
            {k.label} <span className="tabular-nums opacity-70">{counts[k.key] ?? 0}</span>
          </button>
        ))}
      </div>
      {error && <p className="text-xs text-red-600 mb-2">타임라인을 불러오지 못했습니다: {error}</p>}
      {!runId ? (
        <p className="text-sm text-slate-400 py-8 text-center">현재 실험(run)을 확인하는 중…</p>
      ) : loading ? (
        <p className="text-sm text-slate-400 py-8 text-center">불러오는 중…</p>
      ) : items.length === 0 ? (
        !error && (
          <p className="text-sm text-slate-400 py-8 text-center">
            {all.length === 0 ? "이 실험에 기록된 이벤트가 없습니다" : "조건에 맞는 항목이 없습니다"}
          </p>
        )
      ) : (
        <>
          <p className="text-xs text-slate-400 mb-2">
            {filtered.length}건{filtered.length > items.length ? ` 중 최근 ${items.length}건` : ""} · 10초마다 갱신
          </p>
          <ol className="space-y-1 max-h-[70vh] overflow-y-auto">
            {items.map((it) => <TimelineRow key={`${it.type}:${it.id}`} item={it} />)}
          </ol>
          {filtered.length > items.length && (
            <button type="button" onClick={() => setShown((n) => n + PAGE)}
              className="mt-2 w-full text-xs py-1 rounded border border-slate-300 text-slate-600 hover:bg-slate-50">
              {Math.min(PAGE, filtered.length - items.length)}건 더 보기
            </button>
          )}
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
    const p = normalizePrediction(d);
    badge = { text: "엣지 AI", cls: "bg-indigo-100 text-indigo-700" };
    const score = typeof p.score === "number" ? ` (점수 ${p.score.toFixed(3)})` : "";
    text = `${p.isAnomaly ? "이상 판정" : "정상 판정"}${score}`
      + `${p.faultType && p.faultType !== "NONE" ? ` · 추정 ${FAULT_LABELS[p.faultType] ?? p.faultType}` : ""}`
      + `${p.cell != null ? ` · 셀 ${p.cell}` : ""}`
      + `${p.stage ? ` · ${STAGE_LABELS[p.stage] ?? p.stage}` : ""}`
      + `${p.protection ? " · 차단 요청" : ""}`
      + ` · ${modelLabel(p.model)} ${p.version ?? ""}`.trimEnd();
    if (p.protection) cls = "border-red-400";
    else if (p.isAnomaly) cls = "border-indigo-400";
  } else if (type === "ai_result") {
    badge = { text: "서버 AI", cls: "bg-violet-100 text-violet-700" };
    const kind = d.payload?.results?.kind ?? d.payload?.kind;
    text = `${kind ? `${kind} 분석 결과` : "분석 결과"} · ${d.model_version ?? ""}`;
  } else {
    text = type;
  }

  return (
    <li className={`flex items-center gap-2 text-sm border-l-4 pl-2 py-1 ${cls}`} data-timeline-type={type}
      data-event-type={type === "event" ? d.event_type : undefined}>
      <span className="text-xs text-slate-400 tabular-nums w-28 shrink-0">{formatKstDateTime(at)}</span>
      <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${badge.cls}`}>{badge.text}</span>
      <span className="truncate" title={text}>{text}</span>
    </li>
  );
}

/** 고장 주입 이력 — GET /events (장비 전체, 여러 run). 고장 종류·이벤트 유형 필터는 서버에서 거른다 */
function FaultHistory({ deviceId }) {
  const [fault, setFault] = useState("");
  const [eventType, setEventType] = useState("");
  const { data, error, loading } = usePolling(
    () => getEvents({
      device_id: deviceId,
      limit: EVENTS_LIMIT,
      ...(fault ? { fault_type: fault } : {}),
      ...(eventType ? { event_type: eventType } : {}),
    }),
    [deviceId, fault, eventType],
    10000,
  );
  const rows = useMemo(() => groupFaultInjections(data?.items ?? []), [data]);

  return (
    <section className="bg-white rounded p-4">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <h2 className="text-sm font-semibold text-slate-700">고장 주입 이력 — {deviceId}</h2>
        <select value={eventType} onChange={(e) => setEventType(e.target.value)} className="ml-auto border rounded px-2 py-0.5 text-xs"
          aria-label="이벤트 유형">
          <option value="">모든 이벤트 유형</option>
          {Object.entries(EVENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={fault} onChange={(e) => setFault(e.target.value)} className="border rounded px-2 py-0.5 text-xs" aria-label="고장 종류">
          <option value="">모든 고장</option>
          {FAULT_TYPES.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      </div>
      {error && <p className="text-xs text-red-600 mb-2">이벤트를 불러오지 못했습니다: {error}</p>}
      {data?.has_more && (
        <p className="text-xs text-slate-400 mb-2">전체 {data.total}건 중 최근 {EVENTS_LIMIT}건으로 묶었습니다</p>
      )}
      {loading ? (
        <p className="text-sm text-slate-400 py-8 text-center">불러오는 중…</p>
      ) : rows.length === 0 ? (
        !error && <p className="text-sm text-slate-400 py-8 text-center">기록된 이벤트가 없습니다</p>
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

// ---------------------------------------------------------------------------
// 자가진단 (selftest_report_v1) — GET /devices/{id}/health-reports, /runs/{id}/health-reports, 상세 /health-reports/{hash}

const RESULT_STYLE = {
  PASS: { text: "통과", cls: "bg-green-100 text-green-800" },
  WARN: { text: "경고", cls: "bg-amber-100 text-amber-800" },
  FAIL: { text: "실패", cls: "bg-red-100 text-red-800" },
};
const ResultBadge = ({ result }) => {
  const s = RESULT_STYLE[result] ?? { text: result ?? "--", cls: "bg-slate-100 text-slate-600" };
  return <span className={`text-xs px-2 py-0.5 rounded-full ${s.cls}`}>{s.text}</span>;
};

function SelfTestSection({ deviceId, runId }) {
  const [scope, setScope] = useState("device");   // device | run
  const [result, setResult] = useState("");
  const [open, setOpen] = useState(null);
  const params = { limit: 100, ...(result ? { result } : {}) };
  const fetcher = scope === "run"
    ? (runId ? () => getRunHealthReports(runId, params) : null)
    : () => getDeviceHealthReports(deviceId, params);
  const { data, error, loading } = usePolling(fetcher, [scope, deviceId, runId, result], 30000);
  const items = data?.items ?? [];

  return (
    <section className="bg-white rounded p-4">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <h2 className="text-sm font-semibold text-slate-700">자가진단 결과</h2>
        <span className="text-xs text-slate-500">엣지가 보낸 selftest 보고 · 30초마다 갱신</span>
        <div className="ml-auto flex gap-1" role="group" aria-label="범위">
          {[["device", `장비 전체 (${deviceId})`], ["run", "현재 실험"]].map(([k, label]) => (
            <button key={k} type="button" onClick={() => { setScope(k); setOpen(null); }}
              className={`text-xs px-2 py-0.5 rounded border ${
                scope === k ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-300"}`}>
              {label}
            </button>
          ))}
        </div>
        <select value={result} onChange={(e) => setResult(e.target.value)} className="border rounded px-2 py-0.5 text-xs" aria-label="판정">
          <option value="">모든 판정</option>
          {Object.entries(RESULT_STYLE).map(([k, v]) => <option key={k} value={k}>{v.text} ({k})</option>)}
        </select>
      </div>
      {error && <p className="text-xs text-red-600 mb-2">자가진단 이력을 불러오지 못했습니다: {error}</p>}
      {loading ? (
        <p className="text-sm text-slate-400 py-6 text-center">불러오는 중…</p>
      ) : items.length === 0 ? (
        !error && <p className="text-sm text-slate-400 py-6 text-center">기록된 자가진단 결과가 없습니다</p>
      ) : (
        <>
          {data?.has_more && <p className="text-xs text-slate-400 mb-2">전체 {data.total}건 중 최근 {items.length}건</p>}
          <table className="w-full text-xs">
            <thead className="text-slate-500">
              <tr className="text-left">
                <th className="py-1">시작 (KST)</th><th>소요</th><th>판정</th><th>실험</th><th className="text-right">상세</th>
              </tr>
            </thead>
            <tbody className="text-slate-700 tabular-nums">
              {items.map((h) => {
                const dur = h.finished_at ? (Date.parse(h.finished_at) - Date.parse(h.started_at)) / 1000 : null;
                const isOpen = open === h.report_hash;
                return [
                  <tr key={h.report_hash} className="border-t border-slate-100" data-selftest-result={h.result}>
                    <td className="py-1">{formatKstDateTime(h.started_at)}</td>
                    <td>{Number.isFinite(dur) ? `${dur.toFixed(1)} s` : "진행 중/미기록"}</td>
                    <td><ResultBadge result={h.result} /></td>
                    <td className="text-slate-500">{h.run_id ?? "--"}</td>
                    <td className="text-right">
                      <button type="button" className="text-blue-600 hover:underline"
                        onClick={() => setOpen(isOpen ? null : h.report_hash)} aria-expanded={isOpen}>
                        {isOpen ? "닫기" : "항목 보기"}
                      </button>
                    </td>
                  </tr>,
                  isOpen && (
                    <tr key={`${h.report_hash}-d`}>
                      <td colSpan={5} className="bg-slate-50 p-3"><SelfTestDetail hash={h.report_hash} /></td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

/** 자가진단 상세 — payload.checks 의 항목별 결과 */
function SelfTestDetail({ hash }) {
  const { data, error, loading } = usePolling(() => getHealthReport(hash), [hash], 600000);
  if (loading) return <p className="text-slate-400">불러오는 중…</p>;
  if (error) return <p className="text-red-600">상세를 불러오지 못했습니다: {error}</p>;
  const checks = data?.payload?.checks;
  if (!checks || typeof checks !== "object" || Object.keys(checks).length === 0) {
    return <p className="text-slate-500">항목별 결과(checks)가 보고에 없습니다</p>;
  }
  return (
    <dl className="grid grid-cols-[max-content_max-content_1fr] gap-x-4 gap-y-1">
      {Object.entries(checks).map(([name, v]) => {
        const res = typeof v === "object" && v !== null ? (v.result ?? v.status ?? (v.ok === true ? "PASS" : v.ok === false ? "FAIL" : null)) : null;
        const rest = typeof v === "object" && v !== null
          ? Object.entries(v).filter(([k]) => !["result", "status", "ok"].includes(k)).map(([k, x]) => `${k}=${fmtVal(x)}`).join(", ")
          : fmtVal(v);
        return [
          <dt key={`${name}-n`} className="font-semibold text-slate-700">{name}</dt>,
          <dd key={`${name}-r`}>{res ? <ResultBadge result={String(res).toUpperCase()} /> : null}</dd>,
          <dd key={`${name}-v`} className="text-slate-600 break-all">{rest}</dd>,
        ];
      })}
    </dl>
  );
}

function fmtVal(x) {
  if (x == null) return "--";
  if (typeof x === "number") return String(Number(x.toFixed(4)));
  if (typeof x === "object") {
    try { return JSON.stringify(x); } catch { return String(x); }
  }
  return String(x);
}
