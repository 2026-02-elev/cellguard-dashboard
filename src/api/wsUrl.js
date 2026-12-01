import { getToken } from "../auth/session";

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

/** 인증을 붙인 WS 주소 — 계약 F: ?token=<JWT>. 토큰이 없으면(인증 우회 개발 모드) 그대로 */
export function authedWsUrl() {
  const token = getToken();
  if (!token) return wsUrl();
  const url = wsUrl();
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

// WS 가 인증 실패로 닫혔는지 — Gateway 는 1008(Policy Violation) 또는 4401 로 닫는다고 가정한다.
// 이 경우 다시 접속해도 같으므로 REST /auth/me 로 확인해서 401 이면 client.js 가 세션을 지우게 한다.
export const isAuthClose = (code) => code === 1008 || code === 4401 || code === 4001;
