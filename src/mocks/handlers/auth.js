// 인증 목업 (개발 서버 전용 — 운영 빌드에는 들어가지 않는다). 형식은 Gateway(계약 F)와 같다.
//   POST /api/v1/auth/login   { username, password } → 200 { access_token, token_type: "Bearer", user: { username, role } }
//   POST /api/v1/auth/logout  → 204
//   GET  /api/v1/auth/me      → 200 { user: { username, role }, expires_at }
//   실패는 v0.1 6장 형식: 401 { error: { code: "UNAUTHORIZED", message } }
//
// 목업 전용 단순화 (실제 Gateway 는 admin_users 테이블의 비밀번호 해시와 비교하고 HS256 으로 서명한다)
//   - 계정은 .env.development 의 VITE_MOCK_ADMIN_ID / VITE_MOCK_ADMIN_PW. 해시 없이 평문 비교한다.
//   - 토큰은 서명 없는 가짜 JWT(alg: "none")다. 서명 키는 프론트에 두지 않는다. 발급·검증은 Gateway 책임.
//   - 다른 핸들러(rest.js, ws.js)는 토큰을 검사하지 않는다. 그래서 목업에서는 로그인 없이도 API 가 응답한다.
//     /auth/me 만 Authorization 헤더가 없으면 401 을 준다 (토큰 payload 를 읽기만 하고 서명·만료는 보지 않는다).
import { http, HttpResponse } from "msw/http";

const API = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000/api/v1").replace(/\/$/, "");
const ADMIN_ID = import.meta.env.VITE_MOCK_ADMIN_ID;
const ADMIN_PW = import.meta.env.VITE_MOCK_ADMIN_PW;
const TOKEN_TTL_S = 12 * 3600;   // Gateway 와 같은 12시간

const fail = (status, code, message, detail) =>
  HttpResponse.json({ error: { code, message, ...(detail ? { detail } : {}) } }, { status });
const unauthorized = (message) => fail(401, "UNAUTHORIZED", message);

const b64url = (obj) => {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
};

/** 서명 없는 목업 토큰. 형태만 JWT(header.payload.) */
function mockToken(username, expMs) {
  const header = { alg: "none", typ: "JWT" };
  const payload = { sub: username, role: "admin", iat: Math.floor(Date.now() / 1000), exp: Math.floor(expMs / 1000), mock: true };
  return `${b64url(header)}.${b64url(payload)}.`;
}

export const authHandlers = [
  http.post(`${API}/auth/login`, async ({ request }) => {
    let body;
    try { body = await request.json(); } catch { body = null; }
    const { username, password } = body ?? {};
    if (typeof username !== "string" || !username || typeof password !== "string" || !password) {
      return fail(400, "VALIDATION_ERROR", "아이디와 비밀번호를 입력하세요.", { field: !username ? "username" : "password" });
    }
    if (!ADMIN_ID || !ADMIN_PW) {
      console.warn("[mock] VITE_MOCK_ADMIN_ID / VITE_MOCK_ADMIN_PW 가 .env.development 에 없습니다.");
    }
    if (!ADMIN_ID || username !== ADMIN_ID || password !== ADMIN_PW) {
      // 아이디/비밀번호 중 어느 쪽이 틀렸는지 알려주지 않는다
      return unauthorized("아이디 또는 비밀번호가 올바르지 않습니다.");
    }
    const expMs = Date.now() + TOKEN_TTL_S * 1000;
    return HttpResponse.json({ access_token: mockToken(username, expMs), token_type: "Bearer", user: { username, role: "admin" } });
  }),

  http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })),

  http.get(`${API}/auth/me`, ({ request }) => {
    const m = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "");
    if (!m) return unauthorized("인증 토큰이 없습니다.");
    try {
      const payload = fromB64url(m[1].split(".")[1]);
      return HttpResponse.json({ user: { username: payload.sub, role: payload.role }, expires_at: payload.exp ? new Date(payload.exp * 1000).toISOString() : null });
    } catch {
      return unauthorized("토큰 형식이 올바르지 않습니다.");
    }
  }),
];
