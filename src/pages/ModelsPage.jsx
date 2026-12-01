import { useEffect, useState } from "react";
import { getDiagnostic, getDiagnostics, getMlops, getModels, getOtaDeployments, getOtaTarget } from "../api/ai";
import { getLatestTelemetry } from "../api/cells";
import { errorText } from "../hooks/usePolling";
import { EDGE_TO_GATEWAY, GATEWAY_MODELS, modelLabel, shortVersion, timeText } from "../hooks/aiEvents";

// 모델 버전 · OTA (명세 ADR-004, 계약 A)
// 1) 엣지가 지금 쓰는 모델 — 최신 텔레메트리 model_ver { residual, fault_classifier, load_classifier } (게이트웨이 이름·버전).
//    엣지가 아직 model_ver 를 싣지 않으면 마지막 진단 기록(SERVICE_START/OTA_RESULT) 1건으로 대신한다(목록 2회 + 상세 1회, 고정).
// 2) 배포 대상 — GET /ota/targets/{gname}?current_version= (404 = 대상 없음)
// 3) OTA 적용 이력 — GET /devices/{id}/ota/deployments (엣지가 POST /ota/deployments 로 보고)
// 4) 서버 모델 레지스트리 — GET /models
// 5) MLOps 상태 — Gateway 프록시 /api/v1/mlops/* (없거나 MLOps 가 꺼져 있으면 그렇게 표시)

const STATUS_STYLE = {
  applied: "bg-green-100 text-green-700", success: "bg-green-100 text-green-700",
  rolled_back: "bg-amber-100 text-amber-800", failed: "bg-red-100 text-red-700", error: "bg-red-100 text-red-700",
};
const STATUS_TEXT = { success: "성공", applied: "적용", failed: "실패", rolled_back: "롤백", error: "오류" };
const STAGE_STYLE = {
  production: "bg-green-100 text-green-700", draft: "bg-slate-100 text-slate-600", archived: "bg-slate-50 text-slate-400",
};
const JOB_STYLE = {
  succeeded: "bg-green-100 text-green-700", running: "bg-blue-100 text-blue-700",
  queued: "bg-slate-100 text-slate-600", failed: "bg-red-100 text-red-700",
};

/** 엣지 이름이나 게이트웨이 이름 → { gname: version } (게이트웨이 이름으로 맞춘다) */
function toGatewayVersions(obj) {
  if (!obj || typeof obj !== "object") return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const g = EDGE_TO_GATEWAY[k] ?? k;
    if (v == null) { out[g] = null; continue; }
    const s = typeof v === "object" ? (v.version ?? v.model_version ?? null) : String(v);
    // 엣지 진단은 "v3", 텔레메트리는 "fault_classifier-v3" — 게이트웨이 형식으로 맞춘다
    out[g] = s && !s.startsWith(`${g}-`) ? `${g}-${s}` : s;
  }
  return out;
}

/** 진단 기록 중 가장 최근 1건(SERVICE_START/OTA_RESULT)의 모델 버전. 목록 2회 + 상세 1회 */
async function versionsFromDiagnostics(deviceId) {
  const lists = await Promise.all(["SERVICE_START", "OTA_RESULT"].map((k) =>
    getDiagnostics(deviceId, k, 1).then((r) => r.data?.items ?? [])));
  const newest = lists.flat().sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))[0];
  if (!newest) return null;
  const d = (await getDiagnostic(newest.diagnostic_hash)).data;
  const det = d?.payload?.details ?? {};
  const versions = toGatewayVersions(det.versions ?? det.ai_models);
  return versions ? { versions, at: d.occurred_at, source: `진단 기록 ${d.kind}` } : null;
}

/** 404 / 503 같은 상태를 사람이 읽는 말로 */
function mlopsError(e) {
  if (e.status === 404) return "Gateway 에 MLOps 프록시(/api/v1/mlops)가 아직 없습니다";
  if (e.status === 502 || e.status === 503 || e.status === 504) return `MLOps 서버가 응답하지 않습니다 (${e.status})`;
  if (e.status === 401 || e.status === 403) return `권한이 없습니다 (${e.status})`;
  return errorText(e);
}

export default function ModelsPage({ deviceId, runId }) {
  const [edge, setEdge] = useState({ loading: true });
  const [targets, setTargets] = useState(null);   // { gname: { state, ... } }
  const [registry, setRegistry] = useState(null);
  const [deploys, setDeploys] = useState(null);
  const [mlops, setMlops] = useState({});         // { models, jobs, residual, scheduler } — 각각 { data } | { error }

  // 1) 엣지가 쓰는 모델 → 2) 그 버전 기준으로 배포 대상 확인
  useEffect(() => {
    if (!deviceId) return undefined;
    let cancelled = false;
    (async () => {
      let found = null;
      let err = null;
      try {
        if (runId) {
          const s = (await getLatestTelemetry(runId)).data;
          const versions = toGatewayVersions(s?.model_ver);
          if (versions) found = { versions, at: s.timestamp_utc, source: "텔레메트리 model_ver" };
        }
        if (!found) found = await versionsFromDiagnostics(deviceId);
      } catch (e) {
        err = errorText(e);
      }
      if (cancelled) return;
      setEdge(found ? { ...found } : { error: err, empty: !err });

      const current = found?.versions ?? {};
      const entries = await Promise.all(GATEWAY_MODELS.map((g) => getOtaTarget(g, current[g] ?? `${g}-none`)
        .then((r) => [g, { state: r.data?.update_available ? "update" : "latest", ...r.data }])
        .catch((e) => [g, e.status === 404 ? { state: "none" }
          : e.status === 401 || e.status === 403 ? { state: "forbidden", error: `관리자 권한으로 조회 불가 (${e.status})` }
            : { state: "error", error: errorText(e) }])));
      if (!cancelled) setTargets(Object.fromEntries(entries));
    })();
    return () => { cancelled = true; };
  }, [deviceId, runId]);

  // 3) 4) 5)
  useEffect(() => {
    if (!deviceId) return undefined;
    let cancelled = false;
    const ok = (fn) => (v) => { if (!cancelled) fn(v); };
    getModels().then(ok((r) => setRegistry(r.data?.items ?? []))).catch(ok((e) => setRegistry({ error: errorText(e) })));
    getOtaDeployments(deviceId).then(ok((r) => setDeploys(r.data?.items ?? []))).catch(ok((e) => setDeploys({ error: errorText(e) })));
    const paths = { models: "models", jobs: "train/jobs", residual: "monitoring/residual", scheduler: "scheduler" };
    for (const [key, path] of Object.entries(paths)) {
      getMlops(path)
        .then(ok((r) => setMlops((m) => ({ ...m, [key]: { data: r.data } }))))
        .catch(ok((e) => setMlops((m) => ({ ...m, [key]: { error: mlopsError(e) } }))));
    }
    return () => { cancelled = true; };
  }, [deviceId]);

  const applied = new Set(Object.values(edge.versions ?? {}).filter(Boolean));
  const targetVersions = new Set(Object.values(targets ?? {}).map((t) => t.target_model?.model_version).filter(Boolean));

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold text-slate-800">모델 버전 · OTA</h1>
        <span className="text-xs text-slate-500">{deviceId}</span>
      </div>

      <section className="bg-white rounded p-4">
        <h2 className="font-semibold text-slate-700 mb-1">엣지가 쓰는 AI 모델 · 배포 대상</h2>
        <p className="text-xs text-slate-500 mb-3">
          {edge.at ? `${timeText(edge.at)} 기준 (${edge.source})` : ""}
          {" "}· 배포 대상은 GET /ota/targets/{"{모델}"} — 엣지가 주기적으로 같은 주소로 새 버전을 확인한다
        </p>
        {edge.loading ? <Muted>불러오는 중…</Muted> : edge.error ? <Err>{edge.error}</Err> : (
          <>
            {edge.empty && <p className="text-sm text-slate-500 mb-3">엣지가 아직 모델 버전을 보고하지 않았습니다 (텔레메트리 model_ver·진단 기록 없음)</p>}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {GATEWAY_MODELS.map((g) => {
                const ver = edge.versions?.[g] ?? null;
                const t = targets?.[g];
                return (
                  <div key={g} className="border border-slate-200 rounded p-3">
                    <div className="text-xs text-slate-500">{g}</div>
                    <div className="font-semibold text-slate-800">{modelLabel(g)}</div>
                    <div className="text-2xl font-bold text-blue-700 mt-1" title={ver ?? ""}>{shortVersion(ver, g) ?? "미설치"}</div>
                    <div className="mt-2 text-xs">
                      {t == null ? <span className="text-slate-400">배포 대상 확인 중…</span>
                        : t.state === "none" ? <span className="text-slate-500">배포 대상 없음 (현 모델 유지)</span>
                          : t.state === "latest" ? <span className="px-1.5 py-0.5 rounded bg-green-100 text-green-700">최신 ({shortVersion(t.target_model?.model_version, g) ?? "배포 대상과 같음"})</span>
                            : t.state === "update" ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                새 버전 {shortVersion(t.target_model?.model_version, g)} 배포 대기 — 엣지가 다음 확인 때 받는다
                              </span>
                            ) : <span className="text-red-600">{t.error}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      <section className="bg-white rounded p-4">
        <h2 className="font-semibold text-slate-700 mb-3">OTA 적용 이력 (엣지 → Gateway 보고)</h2>
        {deploys == null ? <Muted>불러오는 중…</Muted> : deploys.error ? <Err>{deploys.error}</Err> : deploys.length === 0 ? (
          <Muted>기록이 없습니다 — 엣지가 OTA 결과를 POST /ota/deployments 로 보고하면 여기에 나옵니다</Muted>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 border-b">
              <th className="py-2">시각</th><th>모델</th><th>버전</th><th>결과</th><th>오류</th>
            </tr></thead>
            <tbody>
              {deploys.map((o) => (
                <tr key={o.deployment_id} className="border-b border-slate-100">
                  <td className="py-1.5 whitespace-nowrap text-slate-600">{timeText(o.deployed_at)}</td>
                  <td>{modelLabel(o.model_name)}</td>
                  <td className="font-mono text-xs">{o.previous_version ? `${o.previous_version} → ` : ""}{o.model_version}</td>
                  <td><span className={`text-xs px-2 py-0.5 rounded ${STATUS_STYLE[o.status] ?? "bg-slate-100"}`}>{STATUS_TEXT[o.status] ?? o.status}</span></td>
                  <td className="text-xs text-red-600">{o.error_message ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="bg-white rounded p-4">
        <h2 className="font-semibold text-slate-700 mb-3">서버 모델 레지스트리 (Gateway /models)</h2>
        {registry == null ? <Muted>불러오는 중…</Muted> : registry.error ? <Err>{registry.error}</Err> : registry.length === 0 ? (
          <Muted>등록된 모델이 없습니다 — MLOps 가 학습·게이트 통과 후 Gateway 로 모델을 등록하면 여기에 나옵니다</Muted>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b">
                <th className="py-2">모델</th><th>버전</th><th>크기</th><th>SHA-256</th><th>게이트</th><th>등록</th><th>상태</th>
              </tr></thead>
              <tbody>
                {registry.map((m) => (
                  <tr key={m.model_version} className="border-b border-slate-100">
                    <td className="py-1.5">{modelLabel(m.model_name)}</td>
                    <td className="font-mono text-xs">{m.model_version}</td>
                    <td className="text-slate-600">{fmtBytes(m.size_bytes)}</td>
                    <td className="font-mono text-xs text-slate-500" title={m.sha256_hex}>{m.sha256_hex?.slice(0, 12) ?? "--"}</td>
                    <td className="text-xs">{gateText(m.metadata)}</td>
                    <td className="text-slate-600 whitespace-nowrap">{timeText(m.registered_at)}</td>
                    <td className="text-xs space-x-1">
                      {targetVersions.has(m.model_version) && <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">배포 대상</span>}
                      {applied.has(m.model_version) && <span className="px-1.5 py-0.5 rounded bg-green-100 text-green-700">장비 적용</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <MlopsPanel mlops={mlops} />
    </div>
  );
}

function MlopsPanel({ mlops }) {
  const { models, jobs, residual, scheduler } = mlops;
  const manifests = models?.data?.models ?? (Array.isArray(models?.data) ? models.data : []);
  const jobList = Array.isArray(jobs?.data) ? jobs.data : (jobs?.data?.jobs ?? jobs?.data?.items ?? []);
  const r = residual?.data;
  const s = scheduler?.data;
  return (
    <section className="bg-white rounded p-4 space-y-4">
      <h2 className="font-semibold text-slate-700">MLOps 상태 (Gateway 경유 /api/v1/mlops)</h2>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="border border-slate-200 rounded p-3">
          <div className="text-sm font-semibold text-slate-700 mb-2">재학습 스케줄러</div>
          {scheduler == null ? <Muted>불러오는 중…</Muted> : scheduler.error ? <Warn>{scheduler.error}</Warn> : (
            <dl className="text-sm grid grid-cols-2 gap-y-1">
              <dt className="text-slate-500">동작</dt><dd>{s?.running ? "실행 중" : "멈춤"}{s?.interval_min ? ` (${s.interval_min}분마다)` : ""}</dd>
              <dt className="text-slate-500">마지막 확인</dt><dd>{timeText(s?.last_tick)}</dd>
              <dt className="text-slate-500">마지막 결정</dt>
              <dd>{s?.last_decision ? (s.last_decision.retrain ? "재학습" : "유지") : "--"}
                {s?.last_decision?.reasons?.length ? <span className="text-xs text-slate-500"> — {s.last_decision.reasons.join(", ")}</span> : null}</dd>
              {s?.last_error && <><dt className="text-slate-500">오류</dt><dd className="text-red-600 text-xs">{String(s.last_error)}</dd></>}
            </dl>
          )}
        </div>
        <div className="border border-slate-200 rounded p-3">
          <div className="text-sm font-semibold text-slate-700 mb-2">잔차 모델 모니터링 (드리프트·오경보율)</div>
          {residual == null ? <Muted>불러오는 중…</Muted> : residual.error ? <Warn>{residual.error}</Warn> : r?.status !== "ok" ? (
            <p className="text-sm text-slate-500">
              {r?.status === "no_production_model" ? "운영(production) 잔차 모델이 아직 없습니다"
                : r?.status === "no_data" ? "모니터링할 데이터가 아직 없습니다" : `상태: ${r?.status ?? "--"}`}
            </p>
          ) : (
            <dl className="text-sm grid grid-cols-2 gap-y-1">
              <dt className="text-slate-500">모델</dt><dd className="font-mono text-xs">{r.model_version ?? "--"}</dd>
              <dt className="text-slate-500">표본</dt><dd>{r.n_samples ?? "--"}</dd>
              <dt className="text-slate-500">드리프트</dt><dd className={r.drift ? "text-red-600 font-semibold" : "text-green-700"}>{r.drift ? "감지" : "없음"}</dd>
              <dt className="text-slate-500">오경보율 (셀별)</dt><dd>{Array.isArray(r.alarm_rate) ? r.alarm_rate.map((v) => `${(v * 100).toFixed(1)}%`).join(" · ") : "--"}</dd>
              <dt className="text-slate-500">확인 시각</dt><dd>{timeText(r.checked_at)}</dd>
            </dl>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="border border-slate-200 rounded p-3">
          <div className="text-sm font-semibold text-slate-700 mb-2">MLOps 모델 (단계)</div>
          {models == null ? <Muted>불러오는 중…</Muted> : models.error ? <Warn>{models.error}</Warn> : manifests.length === 0 ? (
            <p className="text-sm text-slate-500">MLOps 에 학습된 모델이 없습니다</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">모델</th><th>버전</th><th>단계</th><th>게이트</th></tr></thead>
              <tbody>
                {manifests.map((m) => (
                  <tr key={`${m.name}-${m.version}`} className="border-b border-slate-100">
                    <td className="py-1">{modelLabel(m.name)}</td>
                    <td className="font-mono text-xs">{m.version}</td>
                    <td><span className={`text-xs px-1.5 py-0.5 rounded ${STAGE_STYLE[m.stage] ?? "bg-slate-100"}`}>{m.stage}</span></td>
                    <td className="text-xs">{gateText(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="border border-slate-200 rounded p-3">
          <div className="text-sm font-semibold text-slate-700 mb-2">학습 작업 (최근)</div>
          {jobs == null ? <Muted>불러오는 중…</Muted> : jobs.error ? <Warn>{jobs.error}</Warn> : jobList.length === 0 ? (
            <p className="text-sm text-slate-500">학습 작업 기록이 없습니다</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">시작</th><th>모델</th><th>상태</th><th>결과</th></tr></thead>
              <tbody>
                {[...jobList].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 10).map((j) => (
                  <tr key={j.job_id} className="border-b border-slate-100">
                    <td className="py-1 whitespace-nowrap text-slate-600">{timeText(j.created_at)}</td>
                    <td>{modelLabel(j.model)}</td>
                    <td><span className={`text-xs px-1.5 py-0.5 rounded ${JOB_STYLE[j.status] ?? "bg-slate-100"}`}>{j.status}</span></td>
                    <td className="text-xs">
                      {j.version ?? ""}{j.promoted ? " · 승격" : ""}
                      {j.error && <span className="text-red-600"> {String(j.error).slice(0, 80)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}

function gateText(m) {
  const g = m?.gate ?? m?.metadata?.gate ?? null;
  const passed = m?.gate_passed ?? m?.metadata?.gate_passed ?? (g && typeof g === "object" ? g.passed : null);
  if (passed === true) return <span className="text-green-700">통과</span>;
  if (passed === false) return <span className="text-red-600">미통과</span>;
  return <span className="text-slate-400">--</span>;
}

function fmtBytes(n) {
  if (!Number.isFinite(n)) return "--";
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;
}

const Muted = ({ children }) => <p className="text-sm text-slate-400 py-4 text-center">{children}</p>;
const Err = ({ children }) => <p className="text-sm text-red-600 py-4">불러오지 못했습니다: {children}</p>;
const Warn = ({ children }) => <p className="text-sm text-amber-700">{children}</p>;
