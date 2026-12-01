// 관리자 인증 API (명세 2.1·6.1, 계약 F). Gateway 가 발급·검증한다.
import api from "./client";

/** POST /auth/login → { access_token, token_type: "Bearer", user: { username, role } } (JWT, 12시간) */
export function login(username, password) {
  // 로그인 실패(401)는 세션이 없으니 지울 것도 없다. 오류 메시지는 그대로 화면에 보인다
  return api.post("/auth/login", { username, password }, { skipSessionClear: true });
}

/** POST /auth/logout → 204 (stateless — 서버는 기록만, 토큰은 프론트가 지운다) */
export function logout() {
  return api.post("/auth/logout", null, { skipSessionClear: true });
}

/** GET /auth/me → { user: { username, role, last_login_at }, expires_at } */
export function getMe() {
  return api.get("/auth/me");
}
