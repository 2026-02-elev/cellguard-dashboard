import { getSystemMetrics } from "../api/system";
import { usePolling } from "../hooks/usePolling";
import { fmtBytes, fmtDuration, normalizeMetrics } from "../hooks/systemMetrics";
import { timeText } from "../hooks/aiEvents";

const REFRESH_MS = 10000;
const SERVICE_LABELS = {
  postgres: "PostgreSQL", postgresql: "PostgreSQL", influx: "InfluxDB", influxdb: "InfluxDB",
  mqtt: "MQTT 브로커", broker: "MQTT 브로커", mlops: "MLOps 서버",
};

// 시스템 (명세 8장 운영·모니터링) — 서버 자원과 의존 서비스 상태. GET /system/metrics, 10초마다 갱신
export default function SystemPage() {
  const { data, error, loading } = usePolling(() => getSystemMetrics(), [], REFRESH_MS);
  const m = normalizeMetrics(data);

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="text-2xl font-bold text-slate-800">시스템</h1>
        <span className="text-xs text-slate-500">서버(OCI VM) 자원과 의존 서비스 상태 · {REFRESH_MS / 1000}초마다 갱신</span>
        {m?.at && <span className="ml-auto text-xs text-slate-400">측정 {timeText(m.at)}</span>}
      </div>

      {error && (
        <p role="alert" className="text-sm rounded px-3 py-2 bg-red-50 text-red-700">
          {data ? "갱신 실패 (마지막 값 표시 중): " : "불러오지 못했습니다: "}{error}
          {/\(404/.test(error) && " — Gateway 에 GET /api/v1/system/metrics 가 아직 없습니다"}
        </p>
      )}
      {loading && !data && <p className="text-sm text-slate-400">불러오는 중…</p>}

      {m && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Gauge
              label="CPU 부하 (1분)"
              value={m.load[0] != null ? m.load[0].toFixed(2) : "--"}
              pct={m.load[0] != null && m.cores ? (m.load[0] / m.cores) * 100 : null}
              sub={`5분 ${m.load[1]?.toFixed(2) ?? "--"} · 15분 ${m.load[2]?.toFixed(2) ?? "--"} · 코어 ${m.cores ?? "--"}개`}
            />
            <Gauge
              label="메모리 사용"
              value={m.memPct != null ? `${m.memPct.toFixed(0)}%` : "--"}
              pct={m.memPct}
              sub={`사용 가능 ${fmtBytes(m.memAvail)} / 전체 ${fmtBytes(m.memTotal)}`}
            />
            <Gauge
              label="디스크 사용 (/)"
              value={m.diskPct != null ? `${m.diskPct.toFixed(0)}%` : "--"}
              pct={m.diskPct}
              sub={`남은 공간 ${fmtBytes(m.diskAvail)} / 전체 ${fmtBytes(m.diskTotal)}`}
            />
            <Gauge
              label="Gateway 프로세스 메모리"
              value={fmtBytes(m.procRss)}
              sub={`힙 ${fmtBytes(m.procHeap)} · 가동 ${fmtDuration(m.procUptime)}${m.hostUptime != null ? ` · 서버 가동 ${fmtDuration(m.hostUptime)}` : ""}`}
            />
          </div>

          <section className="bg-white rounded p-4">
            <h2 className="font-semibold text-slate-700 mb-3">의존 서비스</h2>
            {m.services.length === 0 ? (
              <p className="text-sm text-slate-400">서비스 상태 정보가 응답에 없습니다</p>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {m.services.map((s) => (
                  <div key={s.name} className={`rounded border-l-4 p-3 bg-slate-50 ${
                    s.ok === true ? "border-green-500" : s.ok === false ? "border-red-500" : "border-slate-300"}`}>
                    <div className="text-sm font-semibold text-slate-700">{SERVICE_LABELS[s.name] ?? s.name}</div>
                    <div className={`text-sm ${s.ok === true ? "text-green-700" : s.ok === false ? "text-red-700" : "text-slate-500"}`}>
                      {s.ok === true ? "정상" : s.ok === false ? "연결 안 됨" : "알 수 없음"}
                      {s.status && s.status !== "ok" ? ` (${s.status})` : ""}
                      {s.latencyMs != null ? ` · ${s.latencyMs.toFixed(0)} ms` : ""}
                    </div>
                    {s.error && <div className="text-xs text-red-600 mt-1 break-all">{String(s.error)}</div>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Gauge({ label, value, pct, sub }) {
  const tone = pct == null ? "bg-slate-300" : pct >= 90 ? "bg-red-500" : pct >= 75 ? "bg-amber-500" : "bg-green-500";
  return (
    <div className="bg-white rounded p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-2xl font-bold text-slate-800 mt-1">{value}</div>
      {pct != null && (
        <div className="h-1.5 bg-slate-100 rounded mt-2 overflow-hidden">
          <div className={`h-full ${tone}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
        </div>
      )}
      {sub && <div className="text-xs text-slate-400 mt-1">{sub}</div>}
    </div>
  );
}
