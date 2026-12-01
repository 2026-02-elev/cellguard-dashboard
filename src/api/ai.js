import api from "./client";

// ── 엣지 AI 판정 · 모델 버전 ─────────────
// 엣지 AI 판정(②③, load_esr)은 탐지·해제될 때마다 ai_prediction_v1 으로 온다(계약 B)
//   → Gateway ai_predictions → GET /devices/{id}/ai-predictions, WS 토픽 ai (type "ai_prediction").
// 보호 동작과 하위호환 탐지는 fault_event 두 가지로 계속 온다.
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

/** 엣지 AI 판정 이력 — GET /devices/{id}/ai-predictions (최신순, limit ≤ 1000)
 *  params: model_name, is_anomaly, predicted_fault_type, from, to, limit, include_payload */
export function getAiPredictions(deviceId, params = {}) {
  return api.get(`/devices/${encodeURIComponent(deviceId)}/ai-predictions`, {
    params: { include_payload: true, limit: 300, ...params },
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

/** 현재 OTA 배포 대상 — GET /ota/targets/{gname}?current_version= (404 = 배포 대상 없음, 계약 A) */
export function getOtaTarget(gname, currentVersion) {
  return api.get(`/ota/targets/${encodeURIComponent(gname)}`, {
    params: { current_version: currentVersion ?? `${gname}-none` },
  });
}

/** MLOps 상태 (Gateway 프록시 /api/v1/mlops/*). 404·503 이면 화면에서 "연결 안 됨"으로 보인다.
 *  path: "models" | "train/jobs" | "monitoring/residual" | "scheduler" */
export function getMlops(path) {
  return api.get(`/mlops/${path}`, { timeout: 10000 });
}
