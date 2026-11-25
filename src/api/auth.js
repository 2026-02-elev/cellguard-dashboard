// [인증 미구현 — 팀 결정 2026-11-25] 인증은 팀 결정으로 미구현. 이 파일은 나중에 인증을 도입할 때 쓴다 (지우면 다시 만들어야 한다).
// Gateway 연결 모드는 VITE_AUTH_MODE=off 라 화면에 나오지 않는다. 목업·발표 백업 모드(VITE_AUTH_MODE=on)에서만 목업 로그인으로 보인다.
// README "로그인 우회" 참고.
import api from "./client";

// [v0.1 미정의 — 팀 확인 필요] v0.1 에 인증 경로가 없다. 제안 경로 (src/mocks/handlers/auth.js 참고)

/** POST /auth/login → { token, expires_at } */
export function login(username, password) {
  return api.post("/auth/login", { username, password });
}

/** POST /auth/logout */
export function logout() {
  return api.post("/auth/logout");
}

/** GET /auth/me → { username, role } */
export function getMe() {
  return api.get("/auth/me");
}
