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

/**
 * latest 응답 → 샘플 1건 (없으면 null).
 * [v0.1 미정의 — 팀 확인 필요] v0.1 4.3 은 "마지막 샘플 1건" 이라고만 하고 예시가 없다.
 *   - 실제 Gateway(develop): { run_id, item: {…샘플} }   (샘플이 없으면 item: null)
 *   - 우리 목업(MSW):        샘플을 바로 준다
 * 둘 다 받는다. 응답에 item 키가 있으면 item, 없으면 응답 자체를 샘플로 본다.
 */
export function unwrapLatest(body) {
  if (body && typeof body === "object" && "item" in body) return body.item ?? null;
  return body ?? null;
}

/** 최신 샘플 1개 — 명세서 4.3 GET /runs/{run_id}/telemetry/latest (controller_state·trip_reason 확인용). res.data 는 항상 샘플(또는 null) */
export async function getLatestTelemetry(runId) {
  const res = await api.get(`/runs/${runId}/telemetry/latest`);
  return { ...res, data: unwrapLatest(res.data) };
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

/**
 * 자가진단(selftest_report_v1) 이력 — GET /devices/{id}/health-reports, GET /runs/{id}/health-reports.
 * params: { result: PASS|WARN|FAIL, from, to, offset, limit(≤1000) } → { total, has_more, items[{ report_hash, device_id, run_id, started_at, finished_at, result, received_at }] }
 */
export function getDeviceHealthReports(deviceId, params = {}) {
  return api.get(`/devices/${encodeURIComponent(deviceId)}/health-reports`, { params });
}
export function getRunHealthReports(runId, params = {}) {
  return api.get(`/runs/${encodeURIComponent(runId)}/health-reports`, { params });
}
/** 자가진단 상세 — GET /health-reports/{report_hash} → 위 항목 + payload(checks 포함) */
export function getHealthReport(hash) {
  return api.get(`/health-reports/${encodeURIComponent(hash)}`);
}

/** 이벤트 — 명세서 4.4 GET /events */
export function getEvents(params = {}) {
  return api.get("/events", { params });
}

/**
 * 타임라인 항목 1건 → { type, id, at, data }.
 * [v0.1 미정의 — 팀 확인 필요] v0.1 4.4 는 "이벤트와 AI 판정을 시간순으로 합쳐" 라고만 하고 예시가 없다.
 *   - 실제 Gateway(develop): { type: "event"|"ai_prediction"|"ai_result", id, timestamp_utc, data: {…} }
 *   - 우리 목업(MSW):        { kind: "event", ...FaultEvent }  (평평한 형태)
 * 둘 다 받는다. data 가 객체로 있으면 Gateway 형태로 본다.
 */
export function normalizeTimelineItem(it) {
  if (it && typeof it.data === "object" && it.data !== null && "type" in it) {
    return { type: it.type, id: it.id, at: it.timestamp_utc, data: it.data };
  }
  const { kind, occurred_at, timestamp_utc, ...rest } = it ?? {};
  return {
    type: kind ?? "event",
    id: rest.event_id ?? rest.prediction_id ?? rest.result_id,
    at: occurred_at ?? timestamp_utc,
    data: rest,
  };
}

/** 이벤트 + AI 판정 타임라인 — 명세서 4.4 GET /runs/{run_id}/timeline. res.data.items 는 normalizeTimelineItem 형태, 시각순 */
export async function getTimeline(runId) {
  const res = await api.get(`/runs/${runId}/timeline`);
  const items = (res.data?.items ?? []).map(normalizeTimelineItem)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { ...res, data: { ...res.data, items } };
}

/** 열화 추세 — 명세서 4.6 GET /devices/{device_id}/degradation. 팩·셀별 최신 결과 { device_id, count, items[] } */
export function getDegradation(deviceId) {
  return api.get(`/devices/${deviceId}/degradation`);
}

/** 이상 구간 — 서버 AI ⑥ 오토인코더. GET /runs/{run_id}/anomalies → { run_id, available, result|null } */
export function getAnomalies(runId) {
  return api.get(`/runs/${encodeURIComponent(runId)}/anomalies`);
}

/** 잔여 수명 — 명세서 4.6 GET /devices/{device_id}/rul. 팩·셀별 최신 결과 { device_id, count, items[] } */
export function getRul(deviceId) {
  return api.get(`/devices/${deviceId}/rul`);
}