import api from "./client";

/** 운영 지표 — GET /system/metrics (관리자 JWT, 계약 G). Gateway 가 5초 캐시한다 */
export function getSystemMetrics() {
  return api.get("/system/metrics", { timeout: 10000 });
}
