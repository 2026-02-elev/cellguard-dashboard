import api from "./client";

// ── 개요 창 (실시간, DB 아님) ────────────────────────────────
// 개요 창은 WebSocket으로 직접 받는다. 이 파일의 REST 함수는 쓰지 않는다.
// (hooks/useRealtimeTelemetry.js 참고)

// ── 셀 상세 창 (장기, DB 기반 — 명세서 4.3) ──────────────────

/** run 상세 — 명세서 4.2 GET /runs/{run_id} (sample_count / missing_slot_count / event_count 포함) */
export function getRun(runId) {
  return api.get(`/runs/${runId}`);
}

/** run 요약 — 명세서 4.2 GET /runs/{run_id}/summary */
export function getRunSummary(runId) {
  return api.get(`/runs/${runId}/summary`);
}

/** 시계열 조회 — 명세서 4.3 GET /runs/{run_id}/telemetry */
export function getTelemetry(runId, params = {}) {
  // params: { from, to, cell, fields, resolution, agg, include_missing, limit }
  return api.get(`/runs/${runId}/telemetry`, { params });
}

/** 최신 샘플 1개 — 명세서 4.3 GET /runs/{run_id}/telemetry/latest (controller_state·trip_reason 확인용) */
export function getLatestTelemetry(runId) {
  return api.get(`/runs/${runId}/telemetry/latest`);
}

/** 장기 추세 (run을 넘어선 조회) — 명세서 4.3 GET /telemetry/aggregate */
export function getAggregate(params) {
  // params: { device_id, pack_id, from, to, resolution, metric, cell }
  return api.get("/telemetry/aggregate", { params });
}

/** 실험 목록 — 명세서 4.2 GET /devices/{device_id}/runs */
export function getRuns(deviceId, params = {}) {
  return api.get(`/devices/${deviceId}/runs`, { params });
}

/** 장비 목록 — 명세서 4.1 GET /devices */
export function getDevices(params = {}) {
  return api.get("/devices", { params });
}

/** 장비 상태 — 명세서 4.1 GET /devices/{device_id}/health */
export function getDeviceHealth(deviceId) {
  return api.get(`/devices/${deviceId}/health`);
}

/** 이벤트 — 명세서 4.4 GET /events */
export function getEvents(params = {}) {
  return api.get("/events", { params });
}

/** 이벤트 + AI 판정 타임라인 — 명세서 4.4 GET /runs/{run_id}/timeline */
export function getTimeline(runId) {
  return api.get(`/runs/${runId}/timeline`);
}

/** 열화 추세 (제안) — 명세서 4.6 */
export function getDegradation(deviceId) {
  return api.get(`/devices/${deviceId}/degradation`);
}

/** 잔여 수명 (제안) — 명세서 4.6 */
export function getRul(deviceId) {
  return api.get(`/devices/${deviceId}/rul`);
}