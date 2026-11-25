import axios from "axios";
import { clearSession, getToken } from "../auth/session";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  // 서버가 느릴 때(1GB 서버, InfluxDB 범위 조회가 8초를 넘기곤 한다) 일찍 끊으면 화면이 비고 같은 요청이 계속 쌓인다
  timeout: 30000,
});

// 명세서 1.4 — 로그인 토큰(JWT)을 Bearer 로 붙인다. 토큰은 auth/session.js 가 관리한다 (localStorage.cg_token)
api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// 명세서 6장 — 오류 본문 { error: { code, message, detail } } 를 그대로 전달
api.interceptors.response.use(
  (res) => res,
  (err) => {
    const body = err.response?.data;
    const wrapped = new Error(body?.error?.message ?? err.message);
    wrapped.status = err.response?.status;
    wrapped.code = body?.error?.code ?? "NETWORK_ERROR";
    wrapped.detail = body?.error?.detail;
    // 401(토큰 없음·만료·서명 불일치) → 토큰을 지운다 → App 이 로그인 화면으로 바꾼다.
    // 목업은 /auth/me 외에는 토큰을 검사하지 않으므로 실제 Gateway 에서 주로 타는 경로다.
    // 로그인 요청 자체의 401(비밀번호 틀림)은 세션이 없으니 지울 것도 없고, 오류는 그대로 화면에 전달된다.
    // 명령 PIN 이 틀려도(skipSessionClear) 로그인 세션은 그대로 둔다
    if (wrapped.status === 401 && !err.config?.skipSessionClear) clearSession();
    return Promise.reject(wrapped);
  }
);

export default api;
