import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  timeout: 8000,
});

// 명세서 1.4 — 토큰은 로그인(JWT) 결과를 메모리/스토리지에서 읽어 붙인다
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("cg_token");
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
    return Promise.reject(wrapped);
  }
);

export default api;