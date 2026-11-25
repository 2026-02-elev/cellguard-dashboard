import { useMemo } from "react";
import { POLL_MS, useRealtimeTelemetry } from "../hooks/useRealtimeTelemetry";
import { normalizeCells } from "../hooks/useCellData";
import { judgeCells, lastOkSample, qualityText, tripInfo, tripText } from "../hooks/cellStatus";
import TimeSeriesChart from "../components/TimeSeriesChart";

const STATUS_BORDER = {
  normal: "border-green-500",
  warning: "border-amber-500",
  abnormal: "border-red-500",
  unknown: "border-slate-300",
};

const REASON_COLOR = { warning: "text-amber-700", abnormal: "text-red-700", unknown: "text-slate-500" };

const fmt = (v, digits = 2) => (v == null ? "--" : v.toFixed(digits));

export default function OverviewPage({ deviceId, runId }) {
  const { latest, series, connected, stale, backfill, mode, windowSec, cellCount } = useRealtimeTelemetry({ deviceId, runId });
  // poll 모드(VITE_WS_MODE=poll)는 WS 가 아니므로 배지에서 구분한다 (v0.1 6.1 폴링 대비책)
  const connectedLabel = mode === "poll" ? `REST 폴링 (${POLL_MS / 1000}초)` : "실시간 연결됨";

  // TRIPPED 는 마지막 OK 샘플로 본다 (결측 슬롯 1초에 배너가 깜빡이지 않게)
  const trip = useMemo(() => tripInfo(lastOkSample(series)), [series]);

  // 명세서 1.4 — null 은 0 이 아니라 "--" 로. 판정은 절대 임계값 + 셀 간 상대 비교 (hooks/cellStatus.js)
  const cells = useMemo(() => {
    if (!latest) return [];
    return judgeCells(normalizeCells(latest), { trip });
  }, [latest, trip]);

  return (
    <div className="p-6">
      <div className="flex items-center gap-3 mb-4">
        <h1 className="text-2xl font-bold text-slate-800">CellGuard 대시보드</h1>
        <span className={`text-xs px-2 py-0.5 rounded-full ${
          connected ? "bg-green-100 text-green-700" : "bg-slate-200 text-slate-600"}`}>
          {connected ? connectedLabel : "연결 끊김"}
        </span>
        {latest?.source && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
            {latest.source}
          </span>
        )}
      </div>

      {trip && (
        <div role="alert" className="bg-red-600 text-white font-bold px-4 py-3 rounded mb-4">
          {tripText(trip)} — 팩 보호 동작으로 충방전이 차단되었습니다
        </div>
      )}

      {stale && (
        <div className="bg-red-100 text-red-700 p-2 rounded mb-4">
          데이터 수신 중단 — 엣지 또는 브로커 연결을 확인하세요
        </div>
      )}

      <div className="grid grid-cols-4 gap-4 mb-6">
        {(cells.length ? cells : Array.from({ length: 4 }, (_, i) => ({ cellId: i + 1 })))
          .map((c) => (
            <div
              key={c.cellId}
              data-cell={c.cellId} data-status={c.status ?? "unknown"}
              className={`p-4 rounded bg-white border-l-4 ${STATUS_BORDER[c.status] ?? STATUS_BORDER.unknown} ${
                c.tripped ? "border-2 border-red-500" : ""}`}
            >
              <div className="font-semibold">Cell {c.cellId}</div>
              <div className="text-sm text-slate-600">{fmt(c.voltage)} V</div>
              <div className="text-sm text-slate-600">{fmt(c.temperature, 1)} °C</div>

              {/* 품질 표시 — 명세서 2.1 의 voltage_quality / temperature_quality.
                  측정 신뢰도라서 이 줄만 주황이고, 카드 색(셀 상태)은 바꾸지 않는다 */}
              {c.qualityIssues?.length > 0 && (
                <div data-quality className="text-xs text-amber-600 mt-1">{qualityText(c.qualityIssues)}</div>
              )}

              {/* 판정 이유 — "다른 셀보다 7.4°C 높음" 등 */}
              {c.reasons?.length > 0 && (
                <ul className={`text-xs mt-1 ${REASON_COLOR[c.status] ?? "text-slate-500"}`}>
                  {c.reasons.map((r) => <li key={r}>{r}</li>)}
                </ul>
              )}
            </div>
          ))}
      </div>

      {/* 실시간 그래프 — 진입 시 REST 로 최근 5분을 채우고(백필) 이후 WS 로 이어 붙인다 */}
      <div className="bg-white rounded p-4">
        <div className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-2">
          <span>실시간 셀 전압 (최근 {Math.round(series.length)}초)</span>
          {/* 실시간이 먼저 흐르면 그래프는 그리고, 과거 구간만 아직이라고 작게 알린다 */}
          {backfill === "loading" && series.length > 0 && (
            <span className="text-xs font-normal text-slate-400">이전 {windowSec / 60}분 불러오는 중…</span>
          )}
          {/* 백필 실패는 stale 이 아니다. 실시간이 살아 있으면 정상 */}
          {backfill === "failed" && (
            <span className="text-xs font-normal text-amber-600">이전 {windowSec / 60}분을 불러오지 못해 실시간만 표시</span>
          )}
        </div>
        {series.length === 0 ? (
          <div className="text-sm text-slate-400 py-12 text-center">
            {backfill === "loading" ? `최근 ${windowSec / 60}분 불러오는 중…` : "실시간 데이터 대기 중…"}
          </div>
        ) : (
          <TimeSeriesChart
            items={series} field="cell_voltage_v" unit="V"
            xMode="relative" windowSec={windowSec} cellCount={cellCount}
          />
        )}
      </div>

      {/* 실시간 온도 — 같은 series(추가 요청 없음), 같은 5분 창, 같은 셀 색. 셀 3 열화의 주 신호 */}
      {series.length > 0 && (
        <div className="bg-white rounded p-4 mt-4">
          <div className="text-sm font-semibold text-slate-700 mb-2">실시간 셀 온도</div>
          <TimeSeriesChart
            items={series} field="cell_temperature_c" unit="°C"
            xMode="relative" windowSec={windowSec} cellCount={cellCount}
          />
        </div>
      )}
    </div>
  );
}
