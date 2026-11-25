// WebSocket 접속 URL. .env.development 의 VITE_WS_URL 을 우선 사용하고,
// 없으면 API base URL 에서 추론한다.
//   http(s)://host/api/v1  → ws(s)://host/api/v1/ws
//   /api/v1 (같은 출처)    → 지금 페이지의 호스트로 ws(s)://<host>/api/v1/ws  (서버 배포본)
export function wsUrl() {
  const explicit = import.meta.env.VITE_WS_URL;
  if (explicit) return explicit;

  const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
  if (base.startsWith("/")) {
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    return `${scheme}://${window.location.host}${base}/ws`;
  }
  return base.replace(/^http/, "ws") + "/ws";
}
