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
