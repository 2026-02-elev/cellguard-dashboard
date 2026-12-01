import api from "./client";

// ── 엣지 AI 판정 · 모델 버전 (Gateway 기존 API 만 쓴다, 서버 변경 없음) ─────────────
// 엣지 AI 가 고장을 잡으면 fault_event 두 가지가 온다.
//   OBSERVABLE (details.source = "edge_ai")  — 탐지. 같은 (고장, 셀)은 엣지가 120초에 한 번만 보낸다
//   TRIPPED    (details.cause  = "AI_CUTOFF") — 시연모드·고장 재현에서 AI 판정으로 Nano 를 TRIP(배터리 차단)
// 펌웨어 보호 차단도 TRIPPED 로 오는데 cause 가 없고 details.reason 에 트립 사유가 있다.

const AI_EVENT_TYPES = "OBSERVABLE,TRIPPED";
// 개요 창 이벤트 흐름용: 고장 주입 시작(COMMANDED)과 차단 해제(RESET)까지 — "고장 발생 → AI 탐지 → 차단 → 해제"
export const TIMELINE_EVENT_TYPES = "OBSERVABLE,TRIPPED,COMMANDED,RESET";

/** AI 탐지·차단 이벤트 (payload 포함) — GET /events. params.event_type 으로 종류를 바꿀 수 있다 */
export function getAiEvents(deviceId, params = {}) {
  return api.get("/events", {
    params: { device_id: deviceId, event_type: AI_EVENT_TYPES, include_payload: true, limit: 200, ...params },
  });
}

/** 진단 기록 목록 (payload 없음) — GET /devices/{id}/diagnostics?kind= */
export function getDiagnostics(deviceId, kind, limit = 20) {
  return api.get(`/devices/${encodeURIComponent(deviceId)}/diagnostics`, { params: { kind, limit } });
}

/** 진단 기록 1건 (payload 포함) — GET /diagnostics/{hash} */
export function getDiagnostic(hash) {
  return api.get(`/diagnostics/${encodeURIComponent(hash)}`);
}

/** 서버 모델 레지스트리 — GET /models (MLOps → Gateway 연동 뒤 채워진다) */
export function getModels() {
  return api.get("/models", { params: { limit: 50 } });
}

/** 서버가 받은 OTA 적용 결과 — GET /devices/{id}/ota/deployments */
export function getOtaDeployments(deviceId) {
  return api.get(`/devices/${encodeURIComponent(deviceId)}/ota/deployments`, { params: { limit: 50 } });
}
