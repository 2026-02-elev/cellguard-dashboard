import { useMemo } from "react";
import { POLL_MS, useRealtimeTelemetry } from "../hooks/useRealtimeTelemetry";
import { normalizeCells } from "../hooks/useCellData";
import { judgeCells, lastOkSample, qualityText, tripInfo, tripText } from "../hooks/cellStatus";
import TimeSeriesChart from "../components/TimeSeriesChart";
import LiveStatus from "../components/LiveStatus";
import { FAULT_LABELS, timeText } from "../hooks/aiEvents";
import { currentQualityText, fmtCurrent } from "../hooks/packCurrent";

const STATUS_BORDER = {
  normal: "border-green-500",
  warning: "border-amber-500",
  abnormal: "border-red-500",
  unknown: "border-slate-300",
};

const REASON_COLOR = { warning: "text-amber-700", abnormal: "text-red-700", unknown: "text-slate-500" };

const fmt = (v, digits = 2) => (v == null ? "--" : v.toFixed(digits));

// alerts: useFaultAlerts 목록 (App 에서 받는다) — 상태 배너의 차단 원인과 아래 "최근 이벤트"
export default function OverviewPage({ deviceId, runId, alerts = [] }) {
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

  // AI 차단 중이면 원인 셀 카드를 빨갛게 (샘플 시각 기준 5분 안의 AI 차단 알림)
  const cut = useMemo(() => {
    if (!trip || !latest?.timestamp_utc) return null;
    const t = Date.parse(latest.timestamp_utc);
    return alerts.find((a) => a.kind === "cutoff" && t - Date.parse(a.at) < 300000) ?? null;
  }, [trip, latest, alerts]);

  return (
    <div className="p-6">
      <div className="flex items-center gap-3 mb-4">
        <h1 className="text-2xl font-bold text-slate-800">CellGuard 대시보드</h1>
        <span className={`text-xs px-2 py-0.5 rounded-full ${
          connected ? "bg-green-100 text-green-700" : "bg-slate-200 text-slate-600"}`}>
          {connected ? connectedLabel : "연결 끊김"}
        </span>
        {/* 팩 전류 (INA219, A) — 셀 전압과 같은 샘플. null 이면 "--" */}
        <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-700" title={latest?.current_quality ?? ""}>
          팩 전류 {fmtCurrent(latest?.pack_current_a)}
          {currentQualityText(latest?.current_quality) ? ` (${currentQualityText(latest.current_quality)})` : ""}
        </span>
        {latest?.source && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
            {latest.source}
          </span>
        )}
      </div>

      {/* 지금 상태 — 차단 / 고장 발생 / 충전 / 방전 / 밸런싱 / 정상. 시연 때 멀리서도 보이게 크게 */}
      <LiveStatus sample={latest} trip={trip} stale={stale} alerts={alerts} />
      {trip && <span className="sr-only">{tripText(trip)}</span>}

      <EventStrip alerts={alerts} />

      <div className="grid grid-cols-4 gap-4 mb-6">
        {(cells.length ? cells : Array.from({ length: 4 }, (_, i) => ({ cellId: i + 1 })))
          .map((c) => (
            <div
              key={c.cellId}
              data-cell={c.cellId} data-status={c.status ?? "unknown"}
              className={`p-4 rounded border-l-4 ${STATUS_BORDER[c.status] ?? STATUS_BORDER.unknown} ${
                c.tripped ? "border-2 border-red-500" : ""} ${cut?.cell === c.cellId ? "bg-red-50 border-4 border-red-600" : "bg-white"}`}
            >
              <div className="font-semibold">Cell {c.cellId}</div>
              {cut?.cell === c.cellId && (
                <div className="text-sm font-bold text-red-700">AI 차단 원인 — {FAULT_LABELS[cut.faultType] ?? cut.faultType}</div>
              )}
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

// 최근 이벤트 흐름 — 고장 발생 → AI 탐지 → 차단 → 해제. 밸런싱 방전 신호는 뺀다
const STRIP_STYLE = {
  cutoff: "bg-red-600 text-white", trip: "bg-red-100 text-red-800", detect: "bg-amber-200 text-amber-900",
  inject: "bg-orange-100 text-orange-800", reset: "bg-emerald-100 text-emerald-800",
};
const STRIP_TEXT = { cutoff: "AI 차단", trip: "펌웨어 차단", detect: "AI 탐지", inject: "고장 발생", reset: "차단 해제" };

function EventStrip({ alerts }) {
  const shown = alerts.filter((a) => a.match !== "balance").slice(0, 8);
  if (!shown.length) return null;
  return (
    <div className="bg-white rounded p-4 mb-4">
      <div className="text-sm font-semibold text-slate-700 mb-2">최근 이벤트</div>
      <ol className="space-y-1">
        {shown.map((a) => (
          <li key={a.id} data-event={a.kind} className="flex items-center gap-3 text-sm">
            <span className="text-slate-500 whitespace-nowrap w-40">{timeText(a.at)}</span>
            <span className={`text-xs font-bold px-2 py-0.5 rounded w-20 text-center ${STRIP_STYLE[a.kind] ?? "bg-slate-100"}`}>
              {STRIP_TEXT[a.kind] ?? a.kind}
            </span>
            <span className={a.level === "critical" ? "font-bold text-red-700" : "text-slate-700"}>{a.title}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
