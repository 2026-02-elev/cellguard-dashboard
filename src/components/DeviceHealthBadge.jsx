import { useEffect, useState } from "react";
import { getDeviceHealth } from "../api/cells";
import { connectLive } from "../api/liveSocket";
import { usePolling } from "../hooks/usePolling";
import { REALTIME_MODE } from "../hooks/useRealtimeTelemetry";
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
 * 연결 상태 배지 — 명세서 7·8장 "연결 상태 배지" = GET /devices/{id}/health (10초마다) + WS device_status (바뀌는 즉시).
 * WS device_status data: { device_id, online, last_seen_at } — 온라인/오프라인이 바뀔 때 Gateway 가 보낸다.
 * 같이 오는 마지막 자가진단 결과도 작게 보여 준다. 모델 버전은 모델·OTA 탭이 맡는다.
 */
export default function DeviceHealthBadge({ deviceId }) {
  const { data: polled, error } = usePolling(() => getDeviceHealth(deviceId), [deviceId], 10000);
  const [live, setLive] = useState(null);   // { device_id, online, last_seen_at, at } — 마지막 WS device_status
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!deviceId || REALTIME_MODE === "poll") return undefined;
    return connectLive({
      topics: ["device_status"],
      filter: { device_id: deviceId },
      onMessage: (msg) => {
        if (msg.type !== "device_status" || msg.data?.device_id !== deviceId) return;
        setLive({ ...msg.data, at: Date.now() });
      },
    });
  }, [deviceId]);

  // REST 응답보다 새 WS 상태가 있으면 그것을 쓴다. 경과 시간은 마지막 수신 시각에서 다시 센다
  const data = (() => {
    if (!polled && !live) return null;
    const fresher = live && (!polled || Date.parse(live.last_seen_at ?? 0) >= Date.parse(polled.last_seen_at ?? 0)) ? live : null;
    const base = polled ?? {};
    const online = fresher ? Boolean(fresher.online) : base.online;
    const lastSeen = fresher?.last_seen_at ?? base.last_seen_at ?? null;
    const since = lastSeen ? (now - Date.parse(lastSeen)) / 1000 : base.seconds_since_last_seen;
    return { ...base, online, last_seen_at: lastSeen, seconds_since_last_seen: Number.isFinite(since) ? since : base.seconds_since_last_seen };
  })();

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
      {error && (
        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800" title={error}>상태 갱신 실패</span>
      )}
    </span>
  );
}
