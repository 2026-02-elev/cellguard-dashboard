import { gapThresholdMs, splitSegments, timeTicks, valueTicks } from "./chartScale";

const DEFAULT_COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626"];
const W = 900;
const PAD = { l: 56, r: 28, t: 10, b: 26 };

const valueAt = (sample, field, ci) => {
  const raw = sample?.[field];
  const v = Array.isArray(raw) ? raw[ci] : ci === 0 ? raw : undefined;   // cell=N 응답은 단일값
  return typeof v === "number" ? v : null;
};

/**
 * 개요(실시간)·셀 상태(장기) 공용 시계열 차트. 의존성 없이 SVG.
 *
 * x 좌표는 인덱스가 아니라 timestamp_utc 기준이다. 그래서 결측 구간은 시간만큼 벌어지고,
 * 선은 splitSegments 가 끊는다 (MISSING_TELEMETRY·null·긴 공백). 0 으로 잇지 않는다.
 *
 * @param items     TelemetrySample[] (timestamp_utc 포함, 시각순 아니어도 된다)
 * @param field     "cell_voltage_v" 등 길이 cellCount 배열 필드
 * @param xMode     "relative" — 오른쪽 끝(가장 최신 샘플)이 "지금", 폭 windowSec
 *                  "absolute" — from~to(epoch ms 또는 ISO), KST 시각 눈금
 */
export default function TimeSeriesChart({
  items, field, unit = "", xMode = "relative", windowSec = 300, from, to,
  cellCount = 4, colors = DEFAULT_COLORS, height = 220,
}) {
  const H = height;
  const samples = (items ?? [])
    .map((s) => ({ s, t: Date.parse(s?.timestamp_utc) }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);

  // x 범위
  let x0, x1;
  if (xMode === "relative") {
    x1 = samples.length ? samples[samples.length - 1].t : 0;
    x0 = x1 - windowSec * 1000;
  } else {
    x0 = from != null ? +new Date(from) : samples[0]?.t;
    x1 = to != null ? +new Date(to) : samples[samples.length - 1]?.t;
  }
  const inRange = samples.filter((p) => p.t >= x0 && p.t <= x1);

  // y 범위 — null 은 뺀다
  const values = [];
  for (const { s } of inRange) {
    for (let ci = 0; ci < cellCount; ci += 1) {
      const v = valueAt(s, field, ci);
      if (v != null) values.push(v);
    }
  }
  if (!values.length) {
    return <div className="text-sm text-slate-400 py-12 text-center">표시할 값 없음</div>;
  }
  // 최소 표시 폭: 전압은 ADC 분해능(약 8.5 mV)의 6칸 ≈ 0.05 V, 온도는 1 °C (센서 한 단계 약 0.07 °C)
  const minSpan = unit === "V" ? 0.05 : unit === "°C" ? 1 : 0;
  const yScale = valueTicks(Math.min(...values), Math.max(...values), 4, minSpan);

  const xSpan = x1 - x0 || 1;
  const x = (t) => PAD.l + ((t - x0) / xSpan) * (W - PAD.l - PAD.r);
  const y = (v) => H - PAD.b - ((v - yScale.lo) / (yScale.hi - yScale.lo)) * (H - PAD.t - PAD.b);

  const maxGap = gapThresholdMs(inRange.map((p) => p.t));
  const xTicks = timeTicks({ mode: xMode, from: x0, to: x1 });

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${field} 시계열`}>
        {/* y 눈금 */}
        {yScale.ticks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#e2e8f0" />
            <text x={PAD.l - 6} y={y(v) + 3} fontSize="10" fill="#94a3b8" textAnchor="end">
              {v.toFixed(yScale.decimals)}{unit}
            </text>
          </g>
        ))}
        {/* x 축 + 눈금 */}
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="#cbd5e1" />
        {xTicks.map(({ t, label }) => (
          <g key={`x${t}`}>
            <line x1={x(t)} x2={x(t)} y1={H - PAD.b} y2={H - PAD.b + 4} stroke="#cbd5e1" />
            <text x={x(t)} y={H - PAD.b + 16} fontSize="10" fill="#64748b" textAnchor="middle">{label}</text>
          </g>
        ))}
        {/* 셀별 선 — 끊긴 구간마다 따로 그린다. 점 1개짜리 구간은 circle */}
        {Array.from({ length: cellCount }, (_, ci) => {
          const pts = inRange.map(({ s, t }) => ({ t, v: valueAt(s, field, ci) }));
          const color = colors[ci % colors.length];
          return (
            <g key={`c${ci}`} data-cell={ci + 1}>
              {splitSegments(pts, maxGap).map((seg) =>
                seg.length === 1 ? (
                  <circle key={seg[0].t} cx={x(seg[0].t)} cy={y(seg[0].v)} r="2.5" fill={color} />
                ) : (
                  <polyline
                    key={seg[0].t}
                    points={seg.map((p) => `${x(p.t)},${y(p.v)}`).join(" ")}
                    fill="none" stroke={color} strokeWidth="1.5"
                  />
                ))}
            </g>
          );
        })}
      </svg>
      <div className="flex gap-4 mt-2 text-xs text-slate-600">
        {Array.from({ length: cellCount }, (_, i) => (
          <span key={i} className="flex items-center gap-1">
            <span className="inline-block w-3 h-0.5" style={{ background: colors[i % colors.length] }} />
            Cell {i + 1}
          </span>
        ))}
        {xMode === "absolute" && <span className="ml-auto text-slate-400">시각: KST</span>}
      </div>
    </div>
  );
}
