import { useEffect, useState } from "react";
import { useCellData } from "../hooks/useCellData";
import { getTelemetry } from "../api/cells";
import TimeSeriesChart from "../components/TimeSeriesChart";

const RANGE_MS = { "10m": 6e5, "1h": 36e5, "6h": 216e5, "24h": 864e5 };
// 기간마다 점이 300~600개가 되게 고른다. 24h 를 1m(1,440점)로 보면 5분 충방전 톱니 288회가 빽빽한 띠가 된다.
// 5m 묶음 평균은 반주기를 통째로 평균내 톱니가 상쇄되고, 추세(셀 3 HEAT 하락 등)만 남는다.
const RANGE_RESOLUTION = { "10m": "1s", "1h": "10s", "6h": "1m", "24h": "5m" };
const BUCKET_MS = { "1s": 1e3, "10s": 1e4, "1m": 6e4, "5m": 3e5 };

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
  // 요청한 기간(from~to, epoch ms)을 같이 들고 있어야 x축이 "선택한 기간" 전체를 그린다
  const [history, setHistory] = useState({ items: [], from: null, to: null });

  // 장기 시계열은 DB(InfluxDB)에서 기간 단위로 받는다 — 명세서 4.3
  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    const to = Date.now();
    const from = to - RANGE_MS[range];
    // 요청 구간은 묶음 경계에 맞춘다. 양 끝의 덜 찬 묶음(진행 중인 마지막 5분 등)은 평균이 크게 튀어
    // 끝에 가짜 급락·급등이 그려진다. x축은 선택한 기간(from~to) 그대로 둔다.
    const bucket = BUCKET_MS[RANGE_RESOLUTION[range]];
    const qFrom = Math.ceil(from / bucket) * bucket;
    const qTo = Math.floor(to / bucket) * bucket - 1;
    getTelemetry(runId, {
      from: new Date(qFrom).toISOString(), to: new Date(qTo).toISOString(),
      resolution: RANGE_RESOLUTION[range], limit: 2000,
    })
      .then((r) => { if (!cancelled) setHistory({ items: r.data.items ?? [], from, to }); })
      .catch(() => { if (!cancelled) setHistory({ items: [], from, to }); });
    return () => { cancelled = true; };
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
        {history.items.length === 0 ? (
          <div className="text-sm text-slate-400 py-12 text-center">데이터 없음</div>
        ) : (
          <TimeSeriesChart
            items={history.items} field="cell_voltage_v" unit="V"
            xMode="absolute" from={history.from} to={history.to}
          />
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
