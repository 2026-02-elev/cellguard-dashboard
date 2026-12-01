import { useEffect, useState } from "react";
import { getDiagnostic, getDiagnostics, getModels, getOtaDeployments } from "../api/ai";
import { MODEL_LABELS, timeText } from "../hooks/aiEvents";

// 모델 버전 · OTA
// 1) 엣지에 지금 설치된 모델 — 엣지가 올리는 진단 기록에서 읽는다
//    (SERVICE_START: 시작할 때 ai_models, OTA_CHECK / OTA_RESULT: 확인·적용할 때 versions)
// 2) OTA 적용 이력 — 엣지의 OTA_RESULT 진단 기록
// 3) 서버 모델 레지스트리 · OTA 배포 결과 — Gateway /models, /ota/deployments (MLOps → Gateway 연동 뒤 채워진다)

const STATUS_STYLE = {
  applied: "bg-green-100 text-green-700", success: "bg-green-100 text-green-700",
  rolled_back: "bg-amber-100 text-amber-800", failed: "bg-red-100 text-red-700", error: "bg-red-100 text-red-700",
};

async function latestDiag(deviceId, kinds) {
  const lists = await Promise.all(kinds.map((k) => getDiagnostics(deviceId, k, 1).then((r) => r.data?.items ?? [])));
  const newest = lists.flat().sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))[0];
  if (!newest) return null;
  return (await getDiagnostic(newest.diagnostic_hash)).data;
}

export default function ModelsPage({ deviceId }) {
  const [edge, setEdge] = useState({ loading: true });
  const [history, setHistory] = useState(null);
  const [registry, setRegistry] = useState(null);
  const [deploys, setDeploys] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const ok = (fn) => (v) => { if (!cancelled) fn(v); };

    // 1) 설치된 모델 + 마지막 OTA 확인
    Promise.all([
      latestDiag(deviceId, ["SERVICE_START", "OTA_CHECK", "OTA_RESULT"]),
      latestDiag(deviceId, ["OTA_CHECK"]),
    ])
      .then(ok(([installed, check]) => {
        const det = installed?.payload?.details ?? {};
        setEdge({
          versions: det.versions ?? det.ai_models ?? null,
          at: installed?.occurred_at,
          from: installed?.kind,
          edgeVersion: installed?.payload?.edge_version,
          check: check ? { at: check.occurred_at, ...(check.payload?.details ?? {}) } : null,
        });
      }))
      .catch(ok((e) => setEdge({ error: e.message })));

    // 2) OTA 적용 이력 (최근 20건)
    getDiagnostics(deviceId, "OTA_RESULT", 20)
      .then((r) => Promise.all((r.data?.items ?? []).map((it) => getDiagnostic(it.diagnostic_hash).then((d) => d.data))))
      .then(ok((rows) => setHistory(rows)))
      .catch(ok((e) => setHistory({ error: e.message })));

    // 3) 서버 레지스트리
    getModels().then(ok((r) => setRegistry(r.data?.items ?? []))).catch(ok((e) => setRegistry({ error: e.message })));
    getOtaDeployments(deviceId).then(ok((r) => setDeploys(r.data?.items ?? []))).catch(ok((e) => setDeploys({ error: e.message })));
    return () => { cancelled = true; };
  }, [deviceId]);

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold text-slate-800">모델 버전 · OTA</h1>
        <span className="text-xs text-slate-500">{deviceId}</span>
      </div>

      <section className="bg-white rounded p-4">
        <h2 className="font-semibold text-slate-700 mb-1">엣지에 설치된 AI 모델</h2>
        <p className="text-xs text-slate-500 mb-3">
          {edge.at ? `${timeText(edge.at)} 엣지 보고 (${edge.from})` : ""}{edge.edgeVersion ? ` · edge ${edge.edgeVersion}` : ""}
        </p>
        {edge.loading ? <Muted>불러오는 중…</Muted> : edge.error ? <Err>{edge.error}</Err> : !edge.versions ? (
          <Muted>엣지가 아직 모델 버전을 보고하지 않았습니다</Muted>
        ) : (
          <div className="grid grid-cols-3 gap-4">
            {Object.entries(edge.versions).map(([name, ver]) => (
              <div key={name} className="border border-slate-200 rounded p-3">
                <div className="text-xs text-slate-500">{name}</div>
                <div className="font-semibold text-slate-800">{MODEL_LABELS[name] ?? name}</div>
                <div className="text-2xl font-bold text-blue-700 mt-1">{ver ?? "미설치"}</div>
                {edge.check?.result?.[name] && (
                  <div className="mt-2 text-xs">
                    마지막 OTA 확인:{" "}
                    <span className={`px-1.5 py-0.5 rounded ${STATUS_STYLE[edge.check.result[name]] ?? "bg-slate-100 text-slate-600"}`}>
                      {edge.check.result[name]}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {edge.check?.errors && (
          <p className="text-xs text-amber-700 mt-3">
            {timeText(edge.check.at)} OTA 확인 실패 — 엣지가 서버에서 새 모델을 받아오지 못했습니다
            ({Object.values(edge.check.errors)[0]}). 설치된 모델로 판정은 계속합니다.
          </p>
        )}
      </section>

      <section className="bg-white rounded p-4">
        <h2 className="font-semibold text-slate-700 mb-3">OTA 적용 이력 (엣지 보고)</h2>
        {history == null ? <Muted>불러오는 중…</Muted> : history.error ? <Err>{history.error}</Err> : history.length === 0 ? (
          <Muted>아직 OTA 로 모델이 바뀐 적이 없습니다</Muted>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 border-b">
              <th className="py-2">시각</th><th>모델</th><th>버전</th><th>결과</th><th>내용</th>
            </tr></thead>
            <tbody>
              {history.map((d) => {
                const det = d.payload?.details ?? {};
                return (
                  <tr key={d.diagnostic_hash} className="border-b border-slate-100">
                    <td className="py-1.5 whitespace-nowrap text-slate-600">{timeText(d.occurred_at)}</td>
                    <td>{MODEL_LABELS[det.model] ?? det.model}</td>
                    <td className="font-mono">{det.version ?? "--"}</td>
                    <td><span className={`text-xs px-2 py-0.5 rounded ${STATUS_STYLE[det.status] ?? "bg-slate-100"}`}>{det.status}</span></td>
                    <td className="text-xs text-slate-500">{det.detail}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <div className="grid grid-cols-2 gap-4">
        <section className="bg-white rounded p-4">
          <h2 className="font-semibold text-slate-700 mb-3">서버 모델 레지스트리</h2>
          {registry == null ? <Muted>불러오는 중…</Muted> : registry.error ? <Err>{registry.error}</Err> : registry.length === 0 ? (
            <Muted>등록된 모델이 없습니다 — MLOps 가 API Gateway 로 모델을 등록하면 여기에 나옵니다</Muted>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-2">모델</th><th>버전</th><th>등록</th></tr></thead>
              <tbody>
                {registry.map((m) => (
                  <tr key={m.model_version} className="border-b border-slate-100">
                    <td className="py-1.5">{MODEL_LABELS[m.model_name] ?? m.model_name}</td>
                    <td className="font-mono">{m.model_version}</td>
                    <td className="text-slate-600">{timeText(m.registered_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="bg-white rounded p-4">
          <h2 className="font-semibold text-slate-700 mb-3">서버가 받은 OTA 배포 결과</h2>
          {deploys == null ? <Muted>불러오는 중…</Muted> : deploys.error ? <Err>{deploys.error}</Err> : deploys.length === 0 ? (
            <Muted>기록이 없습니다 — 엣지 OTA 가 API Gateway 를 거치게 되면 여기에 나옵니다</Muted>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-2">시각</th><th>모델</th><th>버전</th><th>결과</th></tr></thead>
              <tbody>
                {deploys.map((o) => (
                  <tr key={o.deployment_id} className="border-b border-slate-100">
                    <td className="py-1.5 text-slate-600">{timeText(o.deployed_at)}</td>
                    <td>{MODEL_LABELS[o.model_name] ?? o.model_name}</td>
                    <td className="font-mono">{o.previous_version ? `${o.previous_version} → ` : ""}{o.model_version}</td>
                    <td><span className={`text-xs px-2 py-0.5 rounded ${STATUS_STYLE[o.status] ?? "bg-slate-100"}`}>{o.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}

const Muted = ({ children }) => <p className="text-sm text-slate-400 py-4 text-center">{children}</p>;
const Err = ({ children }) => <p className="text-sm text-red-600 py-4">불러오지 못했습니다: {children}</p>;
