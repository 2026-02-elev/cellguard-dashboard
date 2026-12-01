import { useMemo, useState } from "react";
import { getAnomalies, getDegradation, getRul } from "../api/cells";
import { usePolling } from "../hooks/usePolling";
import TrendChart from "../components/TrendChart";
import { formatKstDateTime } from "../components/chartScale";

const CELL_COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626"];   // TimeSeriesChart 와 같은 셀 색
const POLL_MS = 60000;   // 서버 AI 결과는 배치로 생긴다. 1분이면 충분

// 열화 추세 차트에서 고를 수 있는 지표 — ai_result_v1 degradationPoint 필드 (MLOps degradation.trend()).
// 초기 대비 % : soh_pct = 정전용량 / 첫 구간 정전용량 × 100 (절대값이 없으면 팩 평균 대비),
//               ESR 은 100 + esr_change_pct (첫 구간 대비)
// 팩 평균 대비 : rel_capacitance·rel_esr (같은 구간 4셀 평균 = 1) × 100
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const METRICS = {
  cap_pct: { label: "정전용량 — 초기 대비 %", unit: "%", get: (p) => num(p.soh_pct) },
  esr_pct: { label: "ESR — 초기 대비 %", unit: "%", get: (p) => (num(p.esr_change_pct) == null ? null : 100 + p.esr_change_pct) },
  capacitance_f: { label: "정전용량 (F)", unit: " F", get: (p) => num(p.capacitance_f) },
  esr_ohm: { label: "ESR (Ω)", unit: " Ω", get: (p) => num(p.esr_ohm) },
  rel_cap: { label: "정전용량 — 팩 평균 대비 %", unit: "%", get: (p) => (num(p.rel_capacitance) == null ? null : p.rel_capacitance * 100) },
  rel_esr: { label: "ESR — 팩 평균 대비 %", unit: "%", get: (p) => (num(p.rel_esr) == null ? null : p.rel_esr * 100) },
};
const BASIS_TEXT = { absolute: "첫 분석 구간 대비", relative_to_pack_mean: "팩 평균 대비 (절대 정전용량 없음)" };
const NO_RESULT = "MLOps 가 아직 결과를 보내지 않았습니다";

const fmt = (v, d = 1) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "--");
const cellOf = (it) => it.cell ?? it.cell_id;
const byPackCell = (a, b) => String(a.pack_id).localeCompare(String(b.pack_id)) || cellOf(a) - cellOf(b);

// 열화·수명 — 서버 AI ④ 열화 추정, ⑤ 잔여 수명, ⑥ 구간 이상탐지 (명세 4.6·5.4, 계약 G).
// MLOps 가 주기적으로(PREDICT_INTERVAL_MIN, 기본 60분) 분석해 Gateway 에 올린 결과(ai_result_v1)를 읽는다.
export default function TrendPage({ deviceId, runId }) {
  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="text-2xl font-bold text-slate-800">열화 · 수명</h1>
        <span className="text-xs text-slate-500">서버 AI(MLOps)가 주기적으로 분석한 결과 · 1분마다 확인</span>
      </div>
      <DegradationSection deviceId={deviceId} />
      <RulSection deviceId={deviceId} />
      <AnomalySection runId={runId} />
    </div>
  );
}

/** 결과 없음 안내 — MLOps 가 아직 이 결과를 올리지 않았을 때 */
function Empty({ what, className = "" }) {
  return (
    <div className={`text-center text-sm text-slate-500 ${className}`}>
      <p>{NO_RESULT}</p>
      <p className="text-xs text-slate-400 mt-1">{what} — MLOps 분석 주기(기본 60분)가 지나면 표시됩니다</p>
    </div>
  );
}

/** ⑤ 잔여 수명 카드 — GET /devices/{id}/rul. 신뢰구간·근거 출처를 함께 표시 (4.6 주의) */
function RulSection({ deviceId }) {
  const { data, error, loading } = usePolling(() => getRul(deviceId), [deviceId], POLL_MS);
  const items = useMemo(() => [...(data?.items ?? [])].sort(byPackCell), [data]);
  const minCycles = Math.min(...items.map((r) => r.remaining_cycles ?? Infinity));
  const multiPack = new Set(items.map((r) => r.pack_id)).size > 1;

  return (
    <section>
      <h2 className="text-sm font-semibold text-slate-700 mb-2">⑤ 잔여 수명 (RUL · 신뢰구간)</h2>
      {error && <p className="text-xs text-red-600 mb-2">잔여 수명을 불러오지 못했습니다: {error}</p>}
      {loading ? (
        <p className="text-sm text-slate-400">불러오는 중…</p>
      ) : items.length === 0 ? (
        !error && <Empty what="셀별 잔여 수명(⑤) 결과 없음" className="bg-white rounded p-4" />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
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
                  {ci ? (
                    <div className="text-xs text-slate-500">
                      {Math.round((ci.level ?? 0.95) * 100)}% 신뢰구간 {ci.lower ?? "--"} – {ci.upper ?? "--"}
                    </div>
                  ) : (
                    <div className="text-xs text-slate-400">신뢰구간 정보 없음</div>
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

/** ④ 셀별 열화 추세 — GET /devices/{id}/degradation. 팩·셀별 최신 결과의 points 를 그리고 초기 대비 % 를 표로 보인다 */
function DegradationSection({ deviceId }) {
  const [metric, setMetric] = useState("cap_pct");
  const { data, error, loading } = usePolling(() => getDegradation(deviceId), [deviceId], POLL_MS);
  const items = useMemo(() => [...(data?.items ?? [])].sort(byPackCell), [data]);
  const multiPack = new Set(items.map((d) => d.pack_id)).size > 1;
  const bases = [...new Set(items.map((d) => d.basis).filter(Boolean))];
  const m = METRICS[metric];

  const series = useMemo(() => items.map((d, i) => ({
    label: `${multiPack ? `${d.pack_id} · ` : ""}Cell ${cellOf(d)}`,
    color: CELL_COLORS[(cellOf(d) - 1) % CELL_COLORS.length] ?? CELL_COLORS[i % CELL_COLORS.length],
    points: (d.points ?? []).map((p) => ({ t: Date.parse(p.start_at), v: METRICS[metric].get(p) })),
  })), [items, metric, multiPack]);

  return (
    <section className="bg-white rounded p-4">
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <h2 className="text-sm font-semibold text-slate-700">④ 셀별 열화 추세 (정전용량 · ESR)</h2>
        {bases.length > 0 && (
          <span className="text-xs text-slate-500">초기값 기준: {bases.map((b) => BASIS_TEXT[b] ?? b).join(", ")}</span>
        )}
        <select value={metric} onChange={(e) => setMetric(e.target.value)} className="ml-auto border rounded px-2 py-0.5 text-xs"
          aria-label="열화 지표">
          {Object.entries(METRICS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>
      {error && <p className="text-xs text-red-600 mb-2">열화 추세를 불러오지 못했습니다: {error}</p>}
      {loading ? (
        <p className="text-sm text-slate-400 py-12 text-center">불러오는 중…</p>
      ) : items.length === 0 ? (
        !error && <Empty what="셀별 열화 추정(④) 결과 없음" className="py-12" />
      ) : (
        <>
          <TrendChart series={series} unit={m.unit} />
          <table className="w-full text-xs mt-4">
            <thead className="text-slate-500">
              <tr className="text-left">
                <th className="py-1">셀</th>
                <th className="text-right">정전용량 (초기 대비)</th>
                <th className="text-right">정전용량</th>
                <th className="text-right">ESR (초기 대비)</th>
                <th className="text-right">ESR</th>
                <th className="text-right">팩 평균 대비 C / ESR</th>
                <th className="text-right">분석 구간</th>
                <th className="pl-4">기준 · 모델</th>
              </tr>
            </thead>
            <tbody className="text-slate-700 tabular-nums">
              {items.map((d) => {
                const l = d.latest ?? {};
                const capLow = num(l.soh_pct) != null && l.soh_pct < 80;          // 수명 종료 기준(80%) 아래
                const esrHigh = num(l.esr_change_pct) != null && l.esr_change_pct > 100;  // ESR 2배 초과
                return (
                  <tr key={`${d.pack_id}-${cellOf(d)}`} className="border-t border-slate-100" data-degradation-cell={cellOf(d)}>
                    <td className="py-1">{multiPack ? `${d.pack_id} · ` : ""}Cell {cellOf(d)}</td>
                    <td className={`text-right ${capLow ? "text-red-600 font-semibold" : ""}`}>{fmt(l.soh_pct)}%</td>
                    <td className="text-right">{fmt(l.capacitance_f, 2)} F</td>
                    <td className={`text-right ${esrHigh ? "text-red-600 font-semibold" : ""}`}>
                      {num(l.esr_change_pct) == null ? "--" : `${fmt(100 + l.esr_change_pct)}%`}
                    </td>
                    <td className="text-right">{fmt(l.esr_ohm, 4)} Ω</td>
                    <td className="text-right">
                      {num(l.rel_capacitance) == null ? "--" : `${fmt(l.rel_capacitance * 100)}%`}
                      {" / "}
                      {num(l.rel_esr) == null ? "--" : `${fmt(l.rel_esr * 100)}%`}
                    </td>
                    <td className="text-right">{d.n_points ?? d.points?.length ?? "--"}</td>
                    <td className="pl-4 text-slate-500">{BASIS_TEXT[d.basis] ?? d.basis ?? "--"} · {d.model_version}</td>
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

/** ⑥ 오토인코더 의심 구간 — GET /runs/{run_id}/anomalies. 실험 시간축 띠 + 목록 */
function AnomalySection({ runId }) {
  const { data, error, loading } = usePolling(runId ? () => getAnomalies(runId) : null, [runId], POLL_MS);
  const r = data?.available ? data.result : null;
  const segs = useMemo(
    () => [...(r?.segments ?? [])].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)),
    [r],
  );

  return (
    <section className="bg-white rounded p-4">
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <h2 className="text-sm font-semibold text-slate-700">⑥ 의심 구간 (오토인코더 재구성 오차)</h2>
        <span className="text-xs text-slate-500">실험 {runId ?? "--"}</span>
        {r && (
          <span className="ml-auto text-xs text-slate-500">
            임계값 {fmt(r.threshold, 4)} · {r.n_segments ?? segs.length}개 구간{r.truncated ? " (일부만 표시)" : ""}
            {" · "}{r.model_version} · {formatKstDateTime(r.analyzed_at)} KST
          </span>
        )}
      </div>
      {error && <p className="text-xs text-red-600 mb-2">의심 구간을 불러오지 못했습니다: {error}</p>}
      {!runId ? (
        <p className="text-sm text-slate-400 py-6 text-center">현재 실험(run)을 확인하는 중…</p>
      ) : loading ? (
        <p className="text-sm text-slate-400 py-6 text-center">불러오는 중…</p>
      ) : !r ? (
        !error && <Empty what="이 실험의 구간 이상탐지(⑥) 결과 없음" className="py-6" />
      ) : segs.length === 0 ? (
        <p className="text-sm text-green-700 py-6 text-center">의심 구간이 없습니다 — 모든 구간의 재구성 오차가 임계값 아래입니다</p>
      ) : (
        <>
          <SegmentStrip segs={segs} />
          <table className="w-full text-xs mt-3">
            <thead className="text-slate-500">
              <tr className="text-left">
                <th className="py-1">시작 (KST)</th>
                <th>끝</th>
                <th className="text-right">길이</th>
                <th className="text-right">최대 오차</th>
                <th className="text-right">임계값 대비</th>
                <th className="pl-4">의심 셀</th>
                <th>셀별 기여</th>
              </tr>
            </thead>
            <tbody className="text-slate-700 tabular-nums">
              {segs.map((g, i) => {
                const dur = (Date.parse(g.end_at) - Date.parse(g.start_at)) / 1000;
                return (
                  <tr key={`${g.start_at}-${i}`} className="border-t border-slate-100" data-anomaly-cell={g.suspect_cell}>
                    <td className="py-1">{formatKstDateTime(g.start_at)}</td>
                    <td>{formatKstDateTime(g.end_at)}</td>
                    <td className="text-right">{Number.isFinite(dur) ? `${Math.round(dur)} s` : "--"}</td>
                    <td className="text-right">{fmt(g.max_error, 4)}</td>
                    <td className="text-right">{r.threshold ? `×${fmt(g.max_error / r.threshold, 1)}` : "--"}</td>
                    <td className="pl-4 font-semibold" style={{ color: cellColor(g.suspect_cell) }}>
                      {g.suspect_cell != null ? `Cell ${g.suspect_cell}` : "--"}
                    </td>
                    <td><ShareBar share={g.cell_share} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {r.note && <p className="text-xs text-slate-500 mt-2">{r.note}</p>}
        </>
      )}
    </section>
  );
}

const cellColor = (c) => CELL_COLORS[(Number(c) - 1) % CELL_COLORS.length] ?? "#64748b";

/** 의심 구간을 실험 시간축 띠 위에 표시 (색 = 의심 셀) */
function SegmentStrip({ segs }) {
  const t0 = Math.min(...segs.map((g) => Date.parse(g.start_at)));
  const t1 = Math.max(...segs.map((g) => Date.parse(g.end_at)));
  const span = Math.max(t1 - t0, 1);
  return (
    <div>
      <div className="relative h-6 bg-slate-100 rounded" role="img" aria-label="의심 구간 시간축">
        {segs.map((g, i) => {
          const a = Date.parse(g.start_at);
          const b = Date.parse(g.end_at);
          return (
            <div
              key={`${g.start_at}-${i}`}
              title={`${formatKstDateTime(g.start_at)} · Cell ${g.suspect_cell ?? "?"} · 오차 ${fmt(g.max_error, 4)}`}
              className="absolute top-0 h-full rounded-sm opacity-80"
              style={{
                left: `${((a - t0) / span) * 100}%`,
                width: `max(3px, ${((b - a) / span) * 100}%)`,
                background: cellColor(g.suspect_cell),
              }}
            />
          );
        })}
      </div>
      <div className="flex justify-between text-[11px] text-slate-400 mt-1 gap-2">
        <span>{formatKstDateTime(t0)}</span>
        <span className="space-x-2">
          {CELL_COLORS.map((c, i) => <span key={c} style={{ color: c }}>■ Cell {i + 1}</span>)}
        </span>
        <span>{formatKstDateTime(t1)}</span>
      </div>
    </div>
  );
}

/** 구간 오차 중 셀별 기여 비율 막대 */
function ShareBar({ share }) {
  if (!Array.isArray(share) || share.length === 0) return <span className="text-slate-400">--</span>;
  const total = share.reduce((s, v) => s + (Number(v) || 0), 0) || 1;
  return (
    <div className="flex h-2.5 w-28 rounded overflow-hidden bg-slate-100"
      title={share.map((v, i) => `Cell ${i + 1} ${fmt(((Number(v) || 0) / total) * 100, 0)}%`).join(" · ")}>
      {share.map((v, i) => (
        <div key={i} style={{ width: `${((Number(v) || 0) / total) * 100}%`, background: CELL_COLORS[i % CELL_COLORS.length] }} />
      ))}
    </div>
  );
}

/** source 는 문자열 배열(degradation) 또는 문자열·null(rul) */
function sourceText(src) {
  if (Array.isArray(src)) return src.join(", ");
  return typeof src === "string" ? src : "";
}
