import { useEffect, useState } from "react";
import { useCellData } from "../hooks/useCellData";
import { getAggregate, getTelemetry } from "../api/cells";
import TimeSeriesChart from "../components/TimeSeriesChart";
import { qualityText, tripText } from "../hooks/cellStatus";
import { currentQualityText, fmtCurrent } from "../hooks/packCurrent";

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

export default function CellDetailPage({ deviceId, runId }) {
  const { cells, summary, run, trip, stale, loading, error, latest } = useCellData(runId);
  const [range, setRange] = useState("1h");   // 10m / 1h / 6h / 24h
  // run: 지금 실험만 (GET /runs/{id}/telemetry) · device: 장비 전체, run 을 넘어서 (GET /telemetry/aggregate, 명세서 4.3)
  const [scope, setScope] = useState("run");
  // 요청한 기간(from~to, epoch ms)을 같이 들고 있어야 x축이 "선택한 기간" 전체를 그린다
  const [history, setHistory] = useState({ items: [], from: null, to: null });

  // 장기 시계열은 DB(InfluxDB)에서 기간 단위로 받는다 — 명세서 4.3
  useEffect(() => {
    if (!runId || (scope === "device" && !deviceId)) return;
    let cancelled = false;
    const to = Date.now();
    const from = to - RANGE_MS[range];
    // 요청 구간은 묶음 경계에 맞춘다. 양 끝의 덜 찬 묶음(진행 중인 마지막 5분 등)은 평균이 크게 튀어
    // 끝에 가짜 급락·급등이 그려진다. x축은 선택한 기간(from~to) 그대로 둔다.
    const bucket = BUCKET_MS[RANGE_RESOLUTION[range]];
    const qFrom = Math.ceil(from / bucket) * bucket;
    const qTo = Math.floor(to / bucket) * bucket - 1;
    const params = {
      from: new Date(qFrom).toISOString(), to: new Date(qTo).toISOString(),
      resolution: RANGE_RESOLUTION[range], limit: 2000,
    };
    // aggregate 는 raw 를 받지 않는다. RANGE_RESOLUTION 은 모두 묶음(1s 이상)이라 그대로 쓴다
    const req = scope === "device"
      ? getAggregate({ device_id: deviceId, ...params })
      : getTelemetry(runId, params);
    req
      .then((r) => { if (!cancelled) setHistory({ items: r.data.items ?? [], from, to, error: null }); })
      .catch((e) => { if (!cancelled) setHistory({ items: [], from, to, error: e.message }); });
    return () => { cancelled = true; };
  }, [runId, deviceId, range, scope]);

  if (loading) return <div className="p-6 text-slate-500">불러오는 중…</div>;
  const scopeLabel = scope === "device" ? `장비 전체 ${deviceId}, DB` : "DB";

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-bold text-slate-800">셀 상태 — {runId ?? "run 미선택"}</h1>
        <div className="flex items-center gap-2">
        <div className="flex text-sm border rounded overflow-hidden" role="group" aria-label="조회 범위">
          {[["run", "현재 실험"], ["device", "장비 전체"]].map(([k, label]) => (
            <button key={k} onClick={() => setScope(k)}
              title={k === "device" ? "여러 실험(run)에 걸친 장기 추세 — GET /telemetry/aggregate" : "지금 실험(run)만 — GET /runs/{id}/telemetry"}
              className={`px-2 py-1 ${scope === k ? "bg-slate-800 text-white" : "bg-white text-slate-600"}`}>
              {label}
            </button>
          ))}
        </div>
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
      </div>

      {trip && (
        <div role="alert" className="bg-red-600 text-white font-bold px-4 py-3 rounded mb-4">
          {tripText(trip)} — 팩 보호 동작으로 충방전이 차단되었습니다
        </div>
      )}

      {stale && (
        <div className="bg-red-100 text-red-700 p-2 rounded mb-4">
          데이터 수신 중단{error ? ` — ${error}` : ""}
        </div>
      )}
      {!stale && error && (
        <div role="alert" className="bg-amber-50 text-amber-800 text-sm p-2 rounded mb-4">
          셀 상태 갱신 실패: {error} (10초마다 다시 시도)
        </div>
      )}

      {/* run 요약 카드 — 명세서 4.2. duration_s·data_quality 는 /summary, 개수는 GET /runs/{run_id} */}
      {(summary || run) && (
        <div className="grid grid-cols-5 gap-3 mb-6">
          <SummaryCard
            label={`팩 전류 (INA219)${currentQualityText(latest?.current_quality) ? ` · ${currentQualityText(latest.current_quality)}` : ""}`}
            value={fmtCurrent(latest?.pack_current_a)}
          />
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
            <div
              key={c.cellId} data-cell={c.cellId} data-status={c.status}
              className={`p-4 rounded bg-white border ${
                c.tripped || c.status === "abnormal" ? "border-2 border-red-500" : "border-slate-200"}`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold">Cell {c.cellId}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full ${s.cls}`}>{s.text}</span>
              </div>
              <div className="text-sm text-slate-600 mt-2">{fmt(c.voltage)} V</div>
              <div className="text-sm text-slate-600">{fmt(c.temperature, 1)} °C</div>
              {/* 품질 — 측정 신뢰도. 배지(셀 상태)와 별개로 이 줄만 주황 */}
              {c.qualityIssues?.length > 0 && (
                <div data-quality className="text-xs text-amber-600 mt-1">{qualityText(c.qualityIssues)}</div>
              )}
              {/* 판정 이유 — 10초 묶음 평균 기준 */}
              {c.reasons?.length > 0 && (
                <ul className={`text-xs mt-1 ${c.status === "abnormal" ? "text-red-700" : c.status === "warning" ? "text-amber-700" : "text-slate-500"}`}>
                  {c.reasons.map((r) => <li key={r}>{r}</li>)}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {/* 장기 그래프 — 전부 DB 기반 */}
      <div className="bg-white rounded p-4">
        <div className="text-sm font-semibold text-slate-700 mb-2">셀 전압 추이 ({scopeLabel})</div>
        {history.items.length === 0 ? (
          <div className="text-sm text-slate-400 py-12 text-center">
            {history.error ? `불러오지 못했습니다: ${history.error}` : "데이터 없음"}
          </div>
        ) : (
          <TimeSeriesChart
            items={history.items} field="cell_voltage_v" unit="V"
            xMode="absolute" from={history.from} to={history.to}
          />
        )}
      </div>

      {/* 온도 추이 — 같은 응답(추가 요청 없음). TRIPPED(과온도)와 HEAT 구간이 전압보다 뚜렷하게 보인다 */}
      {history.items.length > 0 && (
        <div className="bg-white rounded p-4 mt-4">
          <div className="text-sm font-semibold text-slate-700 mb-2">셀 온도 추이 ({scopeLabel})</div>
          <TimeSeriesChart
            items={history.items} field="cell_temperature_c" unit="°C"
            xMode="absolute" from={history.from} to={history.to}
          />
        </div>
      )}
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
