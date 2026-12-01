import { getDeviceHealth } from "../api/cells";
import { usePolling } from "../hooks/usePolling";
import { formatKstDateTime } from "./chartScale";

const HEALTH_RESULT = {
  PASS: "bg-green-100 text-green-700",
  WARN: "bg-amber-100 text-amber-800",
  FAIL: "bg-red-100 text-red-700",
};

/** 지난 시간 → "3초 전" / "5분 전" / "2시간 전" */
function ago(s) {
  if (s == null || !Number.isFinite(s)) return "수신 기록 없음";
  if (s < 60) return `${Math.max(0, Math.round(s))}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}

/**
 * 연결 상태 배지 — 명세서 7장 "연결 상태 배지" = GET /devices/{id}/health (seconds_since_last_seen 기준).
 * 같이 오는 마지막 자가진단 결과도 작게 보여 준다. 모델 버전은 모델·OTA 탭이 맡는다. 10초마다 갱신.
 */
export default function DeviceHealthBadge({ deviceId }) {
  const { data, error } = usePolling(() => getDeviceHealth(deviceId), [deviceId], 10000);

  if (!data) {
    return (
      <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-500" title={error ?? ""}>
        {error ? "장비 상태 확인 실패" : "장비 상태 확인 중…"}
      </span>
    );
  }

  const report = data.latest_health_report;
  return (
    <span className="flex items-center gap-1.5 text-xs" data-device-health={data.online ? "online" : "offline"}>
      <span
        className={`px-2 py-0.5 rounded-full flex items-center gap-1 ${
          data.online ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}
        title={`마지막 수신 ${formatKstDateTime(data.last_seen_at)} KST${error ? ` · 갱신 실패: ${error}` : ""}`}
      >
        <span className={`inline-block w-1.5 h-1.5 rounded-full ${data.online ? "bg-green-600" : "bg-red-600"}`} />
        {data.online ? "온라인" : "오프라인"} · {ago(data.seconds_since_last_seen)}
      </span>
      {report && (
        <span
          className={`px-2 py-0.5 rounded-full ${HEALTH_RESULT[report.result] ?? "bg-slate-100 text-slate-600"}`}
          title={`마지막 자가진단 ${formatKstDateTime(report.started_at)} KST`}
        >
          자가진단 {report.result}
        </span>
      )}
    </span>
  );
}
