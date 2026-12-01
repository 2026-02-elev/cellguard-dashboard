import { useMemo, useState } from "react";
import { getDegradation, getRul } from "../api/cells";
import { usePolling } from "../hooks/usePolling";
import TrendChart from "../components/TrendChart";
import { formatKstDateTime } from "../components/chartScale";

const CELL_COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626"];   // TimeSeriesChart 와 같은 셀 색
const POLL_MS = 60000;   // 서버 AI 결과는 배치로 생긴다. 1분이면 충분

// 열화 추세 차트에서 고를 수 있는 지표 — ai_result_v1 degradationPoint 필드
const METRICS = {
  soh_pct: { label: "SOH", unit: "%" },
  capacitance_f: { label: "정전용량", unit: " F" },
  esr_ohm: { label: "ESR", unit: " Ω" },
  esr_change_pct: { label: "ESR 변화율", unit: "%" },
};

const fmt = (v, d = 1) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "--");
const cellOf = (it) => it.cell ?? it.cell_id;
const byPackCell = (a, b) => String(a.pack_id).localeCompare(String(b.pack_id)) || cellOf(a) - cellOf(b);

export default function TrendPage({ deviceId }) {
  return (
    <div className="p-6 space-y-6">
      <RulSection deviceId={deviceId} />
      <DegradationSection deviceId={deviceId} />
    </div>
  );
}

/** 잔여 수명 카드 — 명세서 7장, GET /devices/{id}/rul. 신뢰구간·근거 출처를 함께 표시 (4.6 주의) */
function RulSection({ deviceId }) {
  const { data, error, loading } = usePolling(() => getRul(deviceId), [deviceId], POLL_MS);
  const items = useMemo(() => [...(data?.items ?? [])].sort(byPackCell), [data]);
  const minCycles = Math.min(...items.map((r) => r.remaining_cycles ?? Infinity));
  const multiPack = new Set(items.map((r) => r.pack_id)).size > 1;

  return (
    <section>
      <h2 className="text-sm font-semibold text-slate-700 mb-2">잔여 수명 (RUL)</h2>
      {error && <p className="text-xs text-red-600 mb-2">잔여 수명을 불러오지 못했습니다: {error}</p>}
      {loading ? (
        <p className="text-sm text-slate-400">불러오는 중…</p>
      ) : items.length === 0 ? (
        !error && <p className="text-sm text-slate-400 bg-white rounded p-4">아직 잔여 수명 분석 결과가 없습니다</p>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-4">
            {items.map((r) => {
              const weakest = items.length > 1 && r.remaining_cycles === minCycles;
              const ci = r.confidence_interval;
              return (
                <div key={`${r.pack_id}-${cellOf(r)}`} data-rul-cell={cellOf(r)}
                  className={`bg-white rounded p-4 border ${weakest ? "border-2 border-amber-500" : "border-slate-200"}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{multiPack ? `${r.pack_id} · ` : ""}Cell {cellOf(r)}</span>
                    {weakest && <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">가장 짧음</span>}
                  </div>
                  <div className="mt-2 text-2xl font-bold text-slate-800 tabular-nums">
                    {r.remaining_cycles ?? "--"}<span className="text-sm font-normal text-slate-500"> {r.unit ?? "cycles"}</span>
                  </div>
                  {ci && (
                    <div className="text-xs text-slate-500">
                      {Math.round((ci.level ?? 0.95) * 100)}% 구간 {ci.lower} – {ci.upper}
                    </div>
                  )}
                  <dl className="mt-2 grid grid-cols-2 gap-x-2 text-xs text-slate-600">
                    <dt>SOH</dt><dd className="text-right tabular-nums">{fmt(r.soh_pct)}%</dd>
                    <dt>ESR 비</dt><dd className="text-right tabular-nums">{fmt(r.esr_ratio, 2)}</dd>
                    <dt>현재 사이클</dt><dd className="text-right tabular-nums">{fmt(r.current_cycle, 0)}</dd>
                    <dt>수명 종료 기준</dt><dd className="text-right tabular-nums">SOH {r.eol_soh != null ? fmt(r.eol_soh * 100, 0) : "--"}%</dd>
                  </dl>
                  <div className="mt-2 text-[11px] text-slate-400">
                    {r.model_version} · {formatKstDateTime(r.analyzed_at)} KST
                  </div>
                </div>
              );
            })}
          </div>
          {/* 4.6 주의: 실측 열화가 아니라 학습 데이터 기반 추정값 → 근거 출처를 같이 보여 준다 */}
          <p className="text-xs text-slate-500 mt-2">
            {items[0].note ?? "모델 기반 잔여 수명 추정값입니다."}
            {sourceText(items[0].source) && ` 근거 데이터: ${sourceText(items[0].source)}`}
          </p>
        </>
      )}
    </section>
  );
}

/** 열화 추세 차트 — 명세서 7장, GET /devices/{id}/degradation. 팩·셀별 최신 결과의 points 를 그린다 */
function DegradationSection({ deviceId }) {
  const [metric, setMetric] = useState("soh_pct");
  const { data, error, loading } = usePolling(() => getDegradation(deviceId), [deviceId], POLL_MS);
  const items = useMemo(() => [...(data?.items ?? [])].sort(byPackCell), [data]);
  const multiPack = new Set(items.map((d) => d.pack_id)).size > 1;
  const m = METRICS[metric];

  const series = useMemo(() => items.map((d, i) => ({
    label: `${multiPack ? `${d.pack_id} · ` : ""}Cell ${cellOf(d)}`,
    color: CELL_COLORS[(cellOf(d) - 1) % CELL_COLORS.length] ?? CELL_COLORS[i % CELL_COLORS.length],
    points: (d.points ?? []).map((p) => ({ t: Date.parse(p.start_at), v: typeof p[metric] === "number" ? p[metric] : null })),
  })), [items, metric, multiPack]);

  return (
    <section className="bg-white rounded p-4">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-sm font-semibold text-slate-700">열화 추세</h2>
        <select value={metric} onChange={(e) => setMetric(e.target.value)} className="ml-auto border rounded px-2 py-0.5 text-xs">
          {Object.entries(METRICS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>
      {error && <p className="text-xs text-red-600 mb-2">열화 추세를 불러오지 못했습니다: {error}</p>}
      {loading ? (
        <p className="text-sm text-slate-400 py-12 text-center">불러오는 중…</p>
      ) : items.length === 0 ? (
        !error && <p className="text-sm text-slate-400 py-12 text-center">아직 열화 분석 결과가 없습니다</p>
      ) : (
        <>
          <TrendChart series={series} unit={m.unit} />
          <table className="w-full text-xs mt-4">
            <thead className="text-slate-500">
              <tr className="text-left">
                <th className="py-1">셀</th>
                <th className="text-right">SOH</th>
                <th className="text-right">정전용량</th>
                <th className="text-right">ESR</th>
                <th className="text-right">ESR 변화율</th>
                <th className="text-right">분석 구간</th>
                <th className="pl-4">기준 · 모델</th>
              </tr>
            </thead>
            <tbody className="text-slate-700 tabular-nums">
              {items.map((d) => {
                const l = d.latest ?? {};
                return (
                  <tr key={`${d.pack_id}-${cellOf(d)}`} className="border-t border-slate-100" data-degradation-cell={cellOf(d)}>
                    <td className="py-1">{multiPack ? `${d.pack_id} · ` : ""}Cell {cellOf(d)}</td>
                    <td className="text-right">{fmt(l.soh_pct)}%</td>
                    <td className="text-right">{fmt(l.capacitance_f, 2)} F</td>
                    <td className="text-right">{fmt(l.esr_ohm, 4)} Ω</td>
                    <td className="text-right">{l.esr_change_pct == null ? "--" : `${l.esr_change_pct > 0 ? "+" : ""}${fmt(l.esr_change_pct)}%`}</td>
                    <td className="text-right">{d.n_points ?? d.points?.length ?? "--"}</td>
                    <td className="pl-4 text-slate-500">{d.basis} · {d.model_version}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {sourceText(items[0].source) && (
            <p className="text-xs text-slate-500 mt-2">근거 데이터: {sourceText(items[0].source)}</p>
          )}
        </>
      )}
    </section>
  );
}

/** source 는 문자열 배열(degradation) 또는 문자열·null(rul) */
function sourceText(src) {
  if (Array.isArray(src)) return src.join(", ");
  return typeof src === "string" ? src : "";
}
