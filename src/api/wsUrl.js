// WebSocket 접속 URL. .env.development 의 VITE_WS_URL 을 우선 사용하고,
// 없으면 API base URL 을 http→ws 로 바꿔 추론한다.
export function wsUrl() {
  const explicit = import.meta.env.VITE_WS_URL;
  if (explicit) return explicit;

  const base = import.meta.env.VITE_API_BASE_URL ?? "";
  return base.replace(/^http/, "ws") + "/ws";
}