import { useEffect, useState } from "react";
import { useCellData } from "../hooks/useCellData";
import { getTelemetry } from "../api/cells";

const STATUS_LABEL = {
  normal: { text: "정상", cls: "bg-green-100 text-green-700" },
  warning: { text: "경고", cls: "bg-amber-100 text-amber-700" },
  abnormal: { text: "이상", cls: "bg-red-100 text-red-700" },
  unknown: { text: "확인 불가", cls: "bg-slate-100 text-slate-600" },
};

const fmt = (v, d = 2) => (v == null ? "--" : v.toFixed(d));

export default function CellDetailPage({ runId }) {
  const { cells, summary, run, stale, loading } = useCellData(runId);
  const [range, setRange] = useState("1h");   // 10m / 1h / 6h / 24h
  const [history, setHistory] = useState([]);

  // 장기 시계열은 DB(InfluxDB)에서 기간 단위로 받는다 — 명세서 4.3
  useEffect(() => {
    if (!runId) return;
    const ms = { "10m": 6e5, "1h": 36e5, "6h": 216e5, "24h": 864e5 }[range];
    const from = new Date(Date.now() - ms).toISOString();
    getTelemetry(runId, { from, resolution: range === "10m" ? "1s" : "1m", limit: 2000 })
      .then((r) => setHistory(r.data.items ?? []))
      .catch(() => setHistory([]));
  }, [runId, range]);

  if (loading) return <div className="p-6 text-slate-500">불러오는 중…</div>;

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-bold text-slate-800">셀 상태 — {runId ?? "run 미선택"}</h1>
        <select
          value={range}
          onChange={(e) => setRange(e.target.value)}
          className="border rounded px-2 py-1 text-sm"
        >
          <option value="10m">최근 10분</option>
          <option value="1h">최근 1시간</option>
          <option value="6h">최근 6시간</option>
          <option value="24h">최근 24시간</option>
        </select>
      </div>

      {stale && (
        <div className="bg-red-100 text-red-700 p-2 rounded mb-4">
          데이터 수신 중단
        </div>
      )}

      {/* run 요약 카드 — 명세서 4.2. duration_s·data_quality 는 /summary, 개수는 GET /runs/{run_id} */}
      {(summary || run) && (
        <div className="grid grid-cols-4 gap-3 mb-6">
          <SummaryCard label="실험 시간" value={`${fmt(summary?.duration_s, 0)} s`} />
          <SummaryCard label="샘플 수" value={run?.sample_count ?? "--"} />
          <SummaryCard label="결측 슬롯" value={summary?.data_quality?.missing_telemetry_slots ?? "--"} />
          <SummaryCard label="이벤트" value={run?.event_count ?? "--"} />
        </div>
      )}

      {/* 셀별 상태 */}
      <div className="grid grid-cols-4 gap-4 mb-6">
        {cells.map((c) => {
          const s = STATUS_LABEL[c.status] ?? STATUS_LABEL.unknown;
          return (
            <div key={c.cellId} className="p-4 rounded bg-white border border-slate-200">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Cell {c.cellId}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full ${s.cls}`}>{s.text}</span>
              </div>
              <div className="text-sm text-slate-600 mt-2">{fmt(c.voltage)} V</div>
              <div className="text-sm text-slate-600">{fmt(c.temperature, 1)} °C</div>
            </div>
          );
        })}
      </div>

      {/* 장기 그래프 — 전부 DB 기반 */}
      <div className="bg-white rounded p-4">
        <div className="text-sm font-semibold text-slate-700 mb-2">셀 전압 추이 (DB)</div>
        {history.length === 0 ? (
          <div className="text-sm text-slate-400 py-12 text-center">데이터 없음</div>
        ) : (
          <HistoryChart items={history} field="cell_voltage_v" unit="V" />
        )}
      </div>
    </div>
  );
}

function SummaryCard({ label, value }) {
  return (
    <div className="bg-white rounded p-3 border border-slate-200">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-lg font-semibold text-slate-800">{value}</div>
    </div>
  );
}

function HistoryChart({ items, field, unit }) {
  const W = 900, H = 220, PAD = 36;
  const values = items.flatMap((s) => s[field] ?? []).filter((v) => v != null);
  if (!values.length) return null;

  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const x = (i) => PAD + (i / Math.max(items.length - 1, 1)) * (W - PAD * 2);
  const y = (v) => H - PAD - ((v - min) / span) * (H - PAD * 2);
  const COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626"];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      {[min, (min + max) / 2, max].map((v) => (
        <g key={v}>
          <line x1={PAD} x2={W - PAD} y1={y(v)} y2={y(v)} stroke="#e2e8f0" />
          <text x={4} y={y(v) + 4} fontSize="10" fill="#94a3b8">
            {v.toFixed(2)}{unit}
          </text>
        </g>
      ))}
      {[0, 1, 2, 3].map((ci) => {
        const pts = items
          .map((s, i) => ({ i, v: s[field]?.[ci] }))
          .filter((p) => p.v != null)
          .map((p) => `${x(p.i)},${y(p.v)}`)
          .join(" ");
        return pts ? (
          <polyline key={ci} points={pts} fill="none" stroke={COLORS[ci]} strokeWidth="1.5" />
        ) : null;
      })}
    </svg>
  );
}