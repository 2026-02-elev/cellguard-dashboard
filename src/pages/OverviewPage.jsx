import { useMemo } from "react";
import { useRealtimeTelemetry } from "../hooks/useRealtimeTelemetry";
import { normalizeCells, judgeStatus } from "../hooks/useCellData";

const STATUS_BORDER = {
  normal: "border-green-500",
  warning: "border-amber-500",
  abnormal: "border-red-500",
  unknown: "border-slate-300",
};

const fmt = (v, digits = 2) => (v == null ? "--" : v.toFixed(digits));

export default function OverviewPage({ deviceId, runId }) {
  const { latest, series, connected, stale, backfill, windowSec } = useRealtimeTelemetry({ deviceId, runId });

  // 명세서 1.4 — null 은 0 이 아니라 "--" 로. 품질 나쁘면 주황.
  const cells = useMemo(() => {
    if (!latest) return [];
    return normalizeCells(latest).map((c) => ({ ...c, status: judgeStatus(c) }));
  }, [latest]);

  return (
    <div className="p-6">
      <div className="flex items-center gap-3 mb-4">
        <h1 className="text-2xl font-bold text-slate-800">CellGuard 대시보드</h1>
        <span className={`text-xs px-2 py-0.5 rounded-full ${
          connected ? "bg-green-100 text-green-700" : "bg-slate-200 text-slate-600"}`}>
          {connected ? "실시간 연결됨" : "연결 끊김"}
        </span>
        {latest?.source && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
            {latest.source}
          </span>
        )}
      </div>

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
              className={`p-4 rounded bg-white border-l-4 ${STATUS_BORDER[c.status] ?? STATUS_BORDER.unknown}`}
            >
              <div className="font-semibold">Cell {c.cellId}</div>
              <div className="text-sm text-slate-600">{fmt(c.voltage)} V</div>
              <div className="text-sm text-slate-600">{fmt(c.temperature, 1)} °C</div>

              {/* 품질 표시 — 명세서 2.1 의 voltage_quality / temperature_quality */}
              {(c.voltageQuality && c.voltageQuality !== "VALID") ||
               (c.temperatureQuality && c.temperatureQuality !== "VALID") ? (
                <div className="text-xs text-amber-600 mt-1">
                  품질: {c.voltageQuality ?? "-"} / {c.temperatureQuality ?? "-"}
                </div>
              ) : null}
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
          <LiveChart series={series} />
        )}
      </div>
    </div>
  );
}

// 차트 라이브러리는 팀에서 정한 걸로 교체하세요 (recharts 등).
// 여기서는 의존성 없이 SVG 로 최소 구현 — 좌표 계산만 담당.
function LiveChart({ series }) {
  const W = 900, H = 220, PAD = 36;
  const values = series.flatMap((s) => s.cell_voltage_v ?? []).filter((v) => v != null);
  if (!values.length) return null;

  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const x = (i) => PAD + (i / Math.max(series.length - 1, 1)) * (W - PAD * 2);
  const y = (v) => H - PAD - ((v - min) / span) * (H - PAD * 2);

  const COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626"];

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
        {[min, (min + max) / 2, max].map((v) => (
          <g key={v}>
            <line x1={PAD} x2={W - PAD} y1={y(v)} y2={y(v)} stroke="#e2e8f0" />
            <text x={4} y={y(v) + 4} fontSize="10" fill="#94a3b8">{v.toFixed(2)}V</text>
          </g>
        ))}
        {[0, 1, 2, 3].map((ci) => {
          // 결측(null) 구간은 선을 끊는다 — 명세서 4.3 주의사항
          const pts = series
            .map((s, i) => ({ i, v: s.cell_voltage_v?.[ci] }))
            .filter((p) => p.v != null)
            .map((p) => `${x(p.i)},${y(p.v)}`)
            .join(" ");
          return pts ? (
            <polyline key={ci} points={pts} fill="none" stroke={COLORS[ci]} strokeWidth="1.5" />
          ) : null;
        })}
      </svg>
      <div className="flex gap-4 mt-2 text-xs text-slate-600">
        {COLORS.map((c, i) => (
          <span key={i} className="flex items-center gap-1">
            <span className="inline-block w-3 h-0.5" style={{ background: c }} />
            Cell {i + 1}
          </span>
        ))}
      </div>
    </div>
  );
}