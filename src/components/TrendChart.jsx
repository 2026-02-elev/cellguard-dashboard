import { KST_OFFSET_MS, timeTicks, valueTicks } from "./chartScale";

const W = 900;
const PAD = { l: 56, r: 28, t: 10, b: 26 };
const DAY_MS = 864e5;

/** 며칠에 걸친 범위는 timeTicks(최대 24h 간격)로 부족하다 → 하루 단위 "MM/DD" 눈금 */
function ticksFor(x0, x1) {
  if (x1 - x0 <= 2 * DAY_MS) return timeTicks({ mode: "absolute", from: x0, to: x1 });
  const days = Math.ceil((x1 - x0) / DAY_MS);
  const step = [1, 2, 3, 7, 14, 30].find((d) => days / d <= 6) ?? 30;
  const first = Math.ceil((x0 + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS;
  const out = [];
  for (let t = first; t <= x1; t += step * DAY_MS) {
    out.push({ t, label: new Date(t + KST_OFFSET_MS).toISOString().slice(5, 10).replace("-", "/") });
  }
  return out;
}

/**
 * 계열마다 시각이 다른 점들을 그리는 추세 차트 (열화 추세처럼 셀별로 분석 시점이 다를 때).
 * TimeSeriesChart 는 한 샘플에 4셀 값이 다 들어 있다고 가정하므로 여기서는 계열을 따로 받는다.
 * @param series [{ label, color, points: [{ t: epoch ms, v: number|null }] }]
 */
export default function TrendChart({ series, unit = "", height = 220, decimals }) {
  const H = height;
  const all = series.flatMap((s) => s.points.filter((p) => Number.isFinite(p.t) && p.v != null));
  if (!all.length) return <div className="text-sm text-slate-400 py-12 text-center">표시할 값 없음</div>;

  const ts = all.map((p) => p.t);
  const vs = all.map((p) => p.v);
  let x0 = Math.min(...ts);
  let x1 = Math.max(...ts);
  if (x0 === x1) { x0 -= 36e5; x1 += 36e5; }
  const yScale = valueTicks(Math.min(...vs), Math.max(...vs), 4, unit === "%" ? 1 : 0);
  const x = (t) => PAD.l + ((t - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const y = (v) => H - PAD.b - ((v - yScale.lo) / (yScale.hi - yScale.lo)) * (H - PAD.t - PAD.b);
  const dec = decimals ?? yScale.decimals;

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="추세 차트">
        {yScale.ticks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#e2e8f0" />
            <text x={PAD.l - 6} y={y(v) + 3} fontSize="10" fill="#94a3b8" textAnchor="end">{v.toFixed(dec)}{unit}</text>
          </g>
        ))}
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="#cbd5e1" />
        {ticksFor(x0, x1).map(({ t, label }) => (
          <g key={`x${t}`}>
            <line x1={x(t)} x2={x(t)} y1={H - PAD.b} y2={H - PAD.b + 4} stroke="#cbd5e1" />
            <text x={x(t)} y={H - PAD.b + 16} fontSize="10" fill="#64748b" textAnchor="middle">{label}</text>
          </g>
        ))}
        {series.map((s) => {
          const pts = s.points.filter((p) => Number.isFinite(p.t) && p.v != null).sort((a, b) => a.t - b.t);
          return (
            <g key={s.label} data-series={s.label}>
              {pts.length > 1 && (
                <polyline points={pts.map((p) => `${x(p.t)},${y(p.v)}`).join(" ")}
                  fill="none" stroke={s.color} strokeWidth="1.5" />
              )}
              {pts.map((p) => <circle key={p.t} cx={x(p.t)} cy={y(p.v)} r="2.5" fill={s.color} />)}
            </g>
          );
        })}
      </svg>
      <div className="flex gap-4 mt-2 text-xs text-slate-600">
        {series.map((s) => (
          <span key={s.label} className="flex items-center gap-1">
            <span className="inline-block w-3 h-0.5" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        <span className="ml-auto text-slate-400">시각: KST</span>
      </div>
    </div>
  );
}
