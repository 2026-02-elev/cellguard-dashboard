// REST 목업 — API 명세서 v0.1 4장의 경로·응답 형식 그대로.
// 값은 mockData 의 시뮬레이터 샘플을 실제로 순회·집계해서 만든다 (실제 서버 계산 흉내).
//
// 검증용 장치
//   ?__delay=3000             모든 경로에 붙이면 그만큼 늦게 응답 (최대 30초)
//   GET /api/v1/__mock/error  항상 500 INTERNAL_ERROR
//
// [v0.1 미정의 — 팀 확인 필요] 이 파일에서 임시로 정한 것 (README 목록과 같이 관리)
//   1. GET /runs/{id}/timeline 응답 형태: { run_id, items: [{ kind: "event", ...FaultEvent }] }
//   2. GET /runs/{id}/telemetry 에서 resolution=raw 이면 agg: null
//   3. 묶음(1s 이상) 집계의 voltage_quality: 과반이 VALID 면 VALID, 아니면 가장 많은 비정상 값
//   4. GET /runs/{id}/telemetry?cell=N 응답 형태 (명세 보강 후보 — 아래 pickCell 주석 참고)
//   5. summary 의 residual_max: 산출 근거가 없어 null
//   6. online 판정 10초 (v0.1 8장 #11 의 제안값, 확정 전)
import { delay } from "msw";
import { http, HttpResponse } from "msw/http";
import {
  DEVICE_ID, PACK_ID, RUN_ID, mockDevice, mockEvents, getMockRun, syncToNow,
} from "../../api/mockData";
import { scenario } from "../scenarios";
import {
  mockAnomalies, mockHealthReports, mockMlops, mockModels, mockOtaDeployments, mockOtaTarget, mockPredictions, mockSystemMetrics,
} from "../serverMock";

const restOptions = scenario.rest ?? {};
const MOCK_ERROR_BODY = { error: { code: "INTERNAL_ERROR", message: "검증용 목업 오류입니다." } };

const API = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000/api/v1").replace(/\/$/, "");
// [v0.1 미정의 — 팀 확인 필요] online 판정 임계값. 8장 #11 의 제안값(마지막 수신 후 10초)을 임시로 쓴다.
const ONLINE_THRESHOLD_S = 10;
const RESOLUTION_MS = { raw: 0, "1s": 1e3, "10s": 1e4, "1m": 6e4, "5m": 3e5 };
const AGGS = ["mean", "min", "max", "last"];

// ── 공통: 6장 오류 형식 ─────────────────────────────────────
class ApiError extends Error {
  constructor(status, code, message, detail) {
    super(message);
    Object.assign(this, { status, code, detail });
  }
}
const notFound = (field, value) =>
  new ApiError(404, "NOT_FOUND", `${field} '${value}' 을(를) 찾을 수 없습니다.`, { [field]: value });
const invalid = (field, expected, message) =>
  new ApiError(400, "VALIDATION_ERROR", message ?? `쿼리 파라미터 ${field}의 형식이 올바르지 않습니다.`, { field, expected });

/** resolver 를 감싸 ApiError 를 { error: { code, message, detail } } 로 바꾼다 */
const route = (resolver) => async (info) => {
  try {
    return await resolver(info);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return HttpResponse.json(
      { error: { code: e.code, message: e.message, ...(e.detail ? { detail: e.detail } : {}) } },
      { status: e.status },
    );
  }
};

const query = (request) => new URL(request.url).searchParams;

function parseTime(q, name) {
  const raw = q.get(name);
  if (raw == null || raw === "") return undefined;
  const ms = Date.parse(raw);
  if (Number.isNaN(ms) || !/T.*(Z|[+-]\d\d:?\d\d)$/.test(raw)) throw invalid(name, "ISO 8601 UTC");
  return ms;
}

function parseInt10(q, name, { def, min, max }) {
  const raw = q.get(name);
  if (raw == null || raw === "") return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw invalid(name, `integer ${min}~${max}`);
  return n;
}

const parseBool = (q, name, def) => {
  const raw = q.get(name);
  if (raw == null || raw === "") return def;
  if (raw !== "true" && raw !== "false") throw invalid(name, "true | false");
  return raw === "true";
};

const csv = (q, name) => q.get(name)?.split(",").map((s) => s.trim()).filter(Boolean);

/** 1.4 페이징: offset/limit (기본 100, 최대 1000) → { total, has_more, items } */
function page(list, q) {
  const offset = parseInt10(q, "offset", { def: 0, min: 0, max: Number.MAX_SAFE_INTEGER });
  const limit = parseInt10(q, "limit", { def: 100, min: 1, max: 1000 });
  return { total: list.length, has_more: offset + limit < list.length, items: list.slice(offset, offset + limit) };
}

const assertDevice = (id) => { if (id !== DEVICE_ID) throw notFound("device_id", id); };
const assertRun = (id) => { if (id !== RUN_ID) throw notFound("run_id", id); };

// ── 계산 ────────────────────────────────────────────────────
const isOk = (s) => s.record_status === "OK";
const round = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const tsMs = (s) => Date.parse(s.timestamp_utc);

/** last_seen_at = 마지막 수신 샘플의 received_at (1초마다 갱신되므로 사실상 현재 시각) */
function lastSeen() {
  const samples = syncToNow();
  let at = null;   // 24시간치(86,400개)를 매번 복사하지 않게 뒤에서부터 찾는다
  for (let i = samples.length - 1; i >= 0 && at == null; i -= 1) at = samples[i].received_at ?? null;
  const secondsSince = at ? (Date.now() - Date.parse(at)) / 1000 : null;
  return { at, secondsSince, online: secondsSince != null && secondsSince <= ONLINE_THRESHOLD_S };
}

/** 4.1 GET /devices 항목 형태 */
function deviceView() {
  const seen = lastSeen();
  return {
    device_id: mockDevice.device_id,
    hardware_revision: mockDevice.hardware_revision,
    firmware_version: mockDevice.firmware_version,
    last_seen_at: seen.at,
    online: seen.online,
    active_model_version: mockDevice.active_model_version,
    metadata: mockDevice.metadata,
    created_at: mockDevice.created_at,
  };
}

function runDetail() {
  const samples = syncToNow();
  return {
    ...getMockRun(),
    sample_count: samples.length,
    missing_slot_count: samples.filter((s) => !isOk(s)).length,
    event_count: mockEvents.filter((e) => e.run_id === RUN_ID).length,
  };
}

/** 4.2 summary — v0.1 응답 형식 그대로 (sample_count 등은 4.2 GET /runs/{id} 쪽 필드) */
function runSummary() {
  // 24시간치(86,400개)를 10초마다 훑으므로 중간 배열을 만들지 않고 한 번에 누적한다
  const samples = syncToNow();
  const acc = () => ({ min: Infinity, max: -Infinity, sum: 0, n: 0 });
  const add = (a, x) => {
    if (x == null) return;
    if (x < a.min) a.min = x;
    if (x > a.max) a.max = x;
    a.sum += x; a.n += 1;
  };
  const done = (a) => (a.n ? { min: a.min, max: a.max, avg: a.sum / a.n } : { min: null, max: null, avg: null });
  const volt = [0, 1, 2, 3].map(acc), temp = [0, 1, 2, 3].map(acc), cur = acc();
  let okCount = 0, voltageInvalid = 0, currentUnavailable = 0, tempSaturated = 0;
  for (const s of samples) {
    if (!isOk(s)) continue;
    okCount += 1;
    for (let i = 0; i < 4; i += 1) {
      add(volt[i], s.cell_voltage_v?.[i]);
      add(temp[i], s.cell_temperature_c?.[i]);
    }
    add(cur, s.pack_current_a);
    if (s.voltage_quality !== "VALID") voltageInvalid += 1;
    if (s.current_quality === "INA219_UNAVAILABLE") currentUnavailable += 1;
    if (s.temperature_quality?.includes("SATURATED")) tempSaturated += 1;
  }
  const cell_summary = [0, 1, 2, 3].map((i) => {
    const v = done(volt[i]);
    const t = done(temp[i]);
    return {
      cell_id: i + 1,
      voltage_min_v: round(v.min, 3), voltage_max_v: round(v.max, 3), voltage_avg_v: round(v.avg, 3),
      temperature_max_c: round(t.max, 1), temperature_avg_c: round(t.avg, 1),
      residual_max: null,        // [v0.1 미정의 — 팀 확인 필요] 산출 근거(엣지 잔차 출력)가 없어 null
      anomaly_score_max: null,   // 4.2 주의: AI 판정 저장소 확정 전까지 null
    };
  });
  const current = done(cur);
  return {
    run_id: RUN_ID,
    duration_s: samples.length ? (tsMs(samples[samples.length - 1]) - tsMs(samples[0])) / 1000 : 0,
    cell_summary,
    pack_current: { min_a: round(current.min, 3), max_a: round(current.max, 3), avg_a: round(current.avg, 3) },
    data_quality: {
      missing_telemetry_slots: samples.length - okCount,
      voltage_invalid_samples: voltageInvalid,
      current_unavailable_samples: currentUnavailable,
      // [v0.1 미정의 — 팀 확인 필요] temperature_quality enum 이 없어 "SATURATED" 를 가정했다.
      // 시뮬레이터는 VALID / MISSING 만 만들므로 항상 0.
      temperature_saturated_samples: tempSaturated,
    },
  };
}

/** 시각순 samples 에서 [from, to] 구간을 이분 탐색으로 자른다 (24시간치 전체 filter 를 피한다) */
function sliceByTime(samples, from, to) {
  const lowerBound = (ms) => {
    let lo = 0, hi = samples.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tsMs(samples[mid]) < ms) lo = mid + 1; else hi = mid;
    }
    return lo;
  };
  const start = from == null ? 0 : lowerBound(from);
  const end = to == null ? samples.length : lowerBound(to + 1);
  return samples.slice(start, end);
}

const AGG_FN = {
  mean: (xs) => xs.reduce((a, b) => a + b, 0) / xs.length,
  min: (xs) => Math.min(...xs),
  max: (xs) => Math.max(...xs),
  last: (xs) => xs[xs.length - 1],
};

/** resolution 버킷 하나를 1개 항목으로. OK 샘플이 없으면 MISSING 슬롯 */
function aggregateBucket(bucket, startMs, agg) {
  const ok = bucket.filter(isOk);
  const timestamp_utc = new Date(startMs).toISOString();
  if (!ok.length) {
    return { timestamp_utc, record_status: "MISSING_TELEMETRY", current_quality: "MISSING", voltage_quality: "MISSING" };
  }
  const reduce = (xs, d) => (xs.length ? round(AGG_FN[agg](xs), d) : null);
  const perCell = (field, d) => [0, 1, 2, 3].map((i) => reduce(ok.map((s) => s[field]?.[i]).filter((x) => x != null), d));
  const cell_temperature_c = perCell("cell_temperature_c", 1);
  // [v0.1 미정의 — 팀 확인 필요] 묶음의 voltage_quality 규칙.
  // 임시: 과반이 VALID 면 VALID, 아니면 가장 많이 나온 비정상 값.
  // ("하나라도 비정상이면 비정상"으로 하면 60초마다 3초 넣는 불량 샘플 때문에 1분 묶음이 전부 비정상이 된다)
  const bad = ok.filter((s) => s.voltage_quality !== "VALID").map((s) => s.voltage_quality);
  const worst = bad.sort((a, b) => bad.filter((x) => x === b).length - bad.filter((x) => x === a).length)[0];
  const last = ok[ok.length - 1];
  return {
    timestamp_utc,
    record_status: "OK",
    cell_voltage_v: perCell("cell_voltage_v", 3),
    cell_temperature_c,
    temperature_quality: cell_temperature_c.map((v) => (v == null ? "MISSING" : "VALID")),
    pack_current_a: reduce(ok.map((s) => s.pack_current_a).filter((x) => x != null), 3),
    current_quality: last.current_quality,
    voltage_quality: bad.length * 2 > ok.length ? worst : "VALID",
    charge_commanded: last.charge_commanded,
    discharge_commanded: last.discharge_commanded,
  };
}

/** 셀별 배열 필드 (2.1). cell=N 이면 이 필드들을 N번째 원소 하나로 바꾼다 */
const PER_CELL_FIELDS = [
  "cell_voltage_v", "cumulative_tap_voltage_v", "cell_temperature_c", "temperature_quality",
  "heater_pwm_command", "nano_adc_tap_raw", "nano_adc_ntc_raw",
];

/**
 * [v0.1 미정의 — 팀 확인 필요] cell=N 응답 형태 — 명세 보강 후보 (제안).
 * v0.1 4.3 은 "특정 셀만 (1~4). 해당 셀 필드만 반환" 이라고만 하고 형태를 정하지 않았다.
 * 제안:
 *   - 셀별 배열 필드(PER_CELL_FIELDS)는 같은 이름으로 단일값(number|null, enum|null)이 된다.
 *       { timestamp_utc, record_status, cell_voltage_v: 1.52, cell_temperature_c: 26.4,
 *         temperature_quality: "VALID", voltage_quality, pack_current_a, ... }
 *   - 팩 단위 필드(voltage_quality, pack_current_a, current_quality, charge/discharge_commanded 등)는 그대로 둔다.
 *   - 응답 최상위에 "cell": N 을 넣어, 같은 필드 이름이 배열이 아니라 단일값임을 알 수 있게 한다.
 *   - MISSING_TELEMETRY 슬롯은 원래 셀 필드가 없으므로 그대로.
 * 팀 확인 포인트: 같은 필드 이름이 파라미터에 따라 배열/단일값으로 타입이 바뀐다.
 * 클라이언트 타입 정의가 갈라지는 게 싫다면 "길이 4 배열 유지 + 다른 셀은 null" 이 대안이다.
 */
function pickCell(item, index) {
  const out = { ...item };
  for (const key of PER_CELL_FIELDS) {
    if (Array.isArray(out[key])) out[key] = out[key][index] ?? null;
  }
  return out;
}

/** 4.3 telemetry — { run_id, resolution, agg, items[], has_more } (v0.1 예시대로 total 없음) */
function telemetry(q) {
  const from = parseTime(q, "from");
  const to = parseTime(q, "to");
  if (from != null && to != null && from > to) throw invalid("from", "from <= to", "from 이 to 보다 늦습니다.");
  const resolution = q.get("resolution") || "raw";
  if (!(resolution in RESOLUTION_MS)) throw invalid("resolution", Object.keys(RESOLUTION_MS).join(" | "));
  const agg = q.get("agg") || "mean";
  if (!AGGS.includes(agg)) throw invalid("agg", AGGS.join(" | "));
  const includeMissing = parseBool(q, "include_missing", true);
  const limit = parseInt10(q, "limit", { def: 2000, min: 1, max: 20000 });
  const cell = parseInt10(q, "cell", { def: undefined, min: 1, max: 4 });
  const fields = csv(q, "fields");

  const inRange = sliceByTime(syncToNow(), from, to);

  let items;
  if (resolution === "raw") {
    items = inRange;
  } else {
    const size = RESOLUTION_MS[resolution];
    const buckets = new Map();
    for (const s of inRange) {
      const key = Math.floor(tsMs(s) / size) * size;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(s);
    }
    items = [...buckets].map(([start, b]) => aggregateBucket(b, start, agg));
  }
  if (!includeMissing) items = items.filter(isOk);
  if (cell != null) items = items.map((s) => pickCell(s, cell - 1));
  if (fields?.length) {
    const keep = new Set(["timestamp_utc", "record_status", ...fields]);
    items = items.map((s) => Object.fromEntries(Object.entries(s).filter(([k]) => keep.has(k))));
  }

  return {
    run_id: RUN_ID,
    ...(cell != null ? { cell } : {}),   // [v0.1 미정의 — 팀 확인 필요] cell=N 제안 형태 (pickCell 참고)
    resolution,
    // [v0.1 미정의 — 팀 확인 필요] 4.3 은 "agg 는 raw 가 아닐 때만" 이라고만 한다. raw 이면 임시로 null.
    agg: resolution === "raw" ? null : agg,
    items: items.slice(0, limit),
    has_more: items.length > limit,
  };
}

const withoutPayload = (e) => {
  const copy = { ...e };
  delete copy.payload;
  return copy;
};
const byTime = (a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at);

/** 4.4 events — 필터 실제 동작 */
function events(q) {
  syncToNow();
  const runId = q.get("run_id");
  const deviceId = q.get("device_id");
  const types = csv(q, "event_type");
  const faults = csv(q, "fault_type");
  const cellId = parseInt10(q, "cell_id", { def: undefined, min: 1, max: 4 });
  const from = parseTime(q, "from");
  const to = parseTime(q, "to");
  const includePayload = parseBool(q, "include_payload", false);

  const list = mockEvents
    .filter((e) => !runId || e.run_id === runId)
    .filter((e) => !deviceId || e.payload.device_id === deviceId)
    .filter((e) => !types?.length || types.includes(e.event_type))
    .filter((e) => !faults?.length || faults.includes(e.fault_type))
    .filter((e) => cellId == null || e.cell_id === cellId)
    .filter((e) => (from == null || Date.parse(e.occurred_at) >= from) && (to == null || Date.parse(e.occurred_at) <= to))
    .sort(byTime)
    .map((e) => (includePayload ? e : withoutPayload(e)));
  return page(list, q);
}

/**
 * 4.3 telemetry/aggregate — run 을 넘어선 장기 조회. 실제 Gateway(develop) 형태:
 * { device_id, pack_id, resolution, agg, items[], has_more }. from·to 필수, raw 불가, 기본 1m.
 * 목업은 run 이 하나뿐이라 같은 샘플을 같은 규칙으로 묶는다 (telemetry() 재사용).
 */
function aggregate(q) {
  const deviceId = q.get("device_id") || null;
  const packId = q.get("pack_id") || null;
  if (!deviceId && !packId) throw invalid("device_id", "device_id | pack_id", "device_id 또는 pack_id 가 필요합니다.");
  if (!q.get("from") || !q.get("to")) throw invalid("from", "ISO 8601 UTC", "from·to 는 필수입니다.");
  const qq = new URLSearchParams(q);
  if (!qq.get("resolution")) qq.set("resolution", "1m");
  if (qq.get("resolution") === "raw") throw invalid("resolution", "1s | 10s | 1m | 5m", "aggregate 는 raw 를 받지 않습니다.");
  const match = (!deviceId || deviceId === DEVICE_ID) && (!packId || packId === PACK_ID);
  const body = telemetry(qq);
  return {
    device_id: deviceId, pack_id: packId, resolution: body.resolution, agg: body.agg,
    items: match ? body.items : [], has_more: match && body.has_more,
  };
}

// ── 4.6 서버 AI 결과 (열화 추세 · 잔여 수명) ─────────────────
// 실제 Gateway(develop) 의 응답 형태를 따른다 (v0.1 예시와 다르다):
//   degradation: { device_id, count, items: [{ result_id, device_id, run_id, model_version, analyzed_at, ...ai_result_v1.degradation }] }
//   rul:         { device_id, count, items: [{ ..., pack_id, cell_id, remaining_cycles, confidence_interval{lower,upper,level},
//                                              soh_pct, esr_ratio, current_cycle, unit, eol_soh, source, note }] }
// 값: 14일, 12시간마다 분석 구간 1개. 셀 3 이 가장 빨리 열화한다 (목업 시나리오의 셀 3 ESR·HEAT 와 같은 셀).
const AI_DAYS = 14;
const AI_STEP_MS = 12 * 36e5;
const CYCLES_PER_DAY = 144;                  // 10분 충방전 1주기
const SOH_FADE_PER_DAY = [0.12, 0.15, 0.55, 0.10];   // %/일
const ESR_RISE_PER_DAY = [0.30, 0.35, 1.60, 0.25];   // %/일
const EOL_SOH = 0.8;
let aiCache = null;

function mockAiResults() {
  if (aiCache) return aiCache;
  const analyzedMs = Math.floor(Date.now() / 36e5) * 36e5;   // 매시 정각에 분석했다고 본다
  const analyzed_at = new Date(analyzedMs).toISOString();
  const startMs = analyzedMs - AI_DAYS * 864e5;
  const n = (AI_DAYS * 864e5) / AI_STEP_MS;

  const degradation = [0, 1, 2, 3].map((i) => {
    const points = Array.from({ length: n }, (_, k) => {
      const days = (k * AI_STEP_MS) / 864e5;
      const wobble = Math.sin(k * 1.7 + i);   // 측정 흔들림 (재현 가능)
      const soh = 100 - SOH_FADE_PER_DAY[i] * days + 0.15 * wobble;
      const esrChange = ESR_RISE_PER_DAY[i] * days + 0.3 * wobble;
      const at = startMs + k * AI_STEP_MS;
      const esr = 0.030 * (1 + esrChange / 100);
      return {
        run_id: RUN_ID,
        start_at: new Date(at).toISOString(),
        end_at: new Date(at + 6e5).toISOString(),
        regime: k % 2 ? "charge" : "discharge",
        cell: i + 1,
        rel_capacitance: round(soh / 100, 4),
        rel_esr: round(1 + esrChange / 100, 4),
        esr_jump_mv: round(esr * 1000, 1),   // 1 A 계단 기준
        soh_pct: round(soh, 2),
        esr_change_pct: round(esrChange, 2),
        capacitance_f: round(5.0 * soh / 100, 3),
        esr_ohm: round(esr, 5),
      };
    });
    return {
      result_id: `air-deg-${PACK_ID}-c${i + 1}`,
      device_id: DEVICE_ID,
      run_id: RUN_ID,
      model_version: "degr-sc-v1.0.0",
      analyzed_at,
      pack_id: PACK_ID,
      source: ["measured", "synthetic"],
      estimated_at: analyzed_at,
      cell: i + 1,
      basis: "absolute",   // MLOps degradation.py: 절대 정전용량이 있으면 첫 구간 대비
      latest: points[points.length - 1],
      n_points: points.length,
      points,
    };
  });

  const rul = degradation.map((d, i) => {
    const soh = d.latest.soh_pct;
    const fadePerCycle = SOH_FADE_PER_DAY[i] / CYCLES_PER_DAY;
    const cycles = Math.max(0, Math.round((soh - EOL_SOH * 100) / fadePerCycle));
    return {
      result_id: `air-rul-${PACK_ID}-c${i + 1}`,
      device_id: DEVICE_ID,
      run_id: RUN_ID,
      model_version: "rul-sc-v1.0.0",
      analyzed_at,
      pack_id: PACK_ID,
      cell_id: i + 1,
      remaining_cycles: cycles,
      confidence_interval: { lower: Math.round(cycles * 0.82), upper: Math.round(cycles * 1.24), level: 0.95 },
      soh_pct: soh,
      esr_ratio: d.latest.rel_esr,
      current_cycle: AI_DAYS * CYCLES_PER_DAY,
      unit: "cycles",
      eol_soh: EOL_SOH,
      source: null,   // Gateway 는 payload.results.source 를 넣지만 ai_result_v1 스키마상 항상 비어 있다
      note: "모델 기반 잔여 수명 추정값입니다.",
    };
  });

  aiCache = { degradation, rul };
  return aiCache;
}

// ── 핸들러 ──────────────────────────────────────────────────
export const restHandlers = [
  // ?__delay=ms — 응답을 반환하지 않으면 다음 핸들러로 넘어간다
  http.all(`${API}/*`, async ({ request }) => {
    const ms = Number(query(request).get("__delay"));
    if (ms > 0) await delay(Math.min(ms, 30000));
  }),

  http.get(`${API}/__mock/error`, () => HttpResponse.json(MOCK_ERROR_BODY, { status: 500 })),

  // 4.1 장비
  http.get(`${API}/devices`, route(({ request }) => {
    const q = query(request);
    const device = deviceView();
    const list = parseBool(q, "online_only", false) && !device.online ? [] : [device];
    return HttpResponse.json(page(list, q));
  })),

  http.get(`${API}/devices/:deviceId`, route(({ params }) => {
    assertDevice(params.deviceId);
    return HttpResponse.json(deviceView());
  })),

  http.get(`${API}/devices/:deviceId/health`, route(({ params }) => {
    assertDevice(params.deviceId);
    const seen = lastSeen();
    return HttpResponse.json({
      device_id: DEVICE_ID,
      last_seen_at: seen.at,
      seconds_since_last_seen: round(seen.secondsSince, 1),
      online: seen.online,
      latest_health_report: {
        report_hash: "9f2c0000000000000000000000000000000000000000000000000000000000aa",
        result: "PASS",
        started_at: getMockRun().created_at,
        finished_at: getMockRun().first_sample_at,
      },
      latest_deployment: {
        deployment_id: "dep-0007",
        model_version: mockDevice.active_model_version,
        status: "success",
        deployed_at: "2026-11-17T22:10:04.000Z",
      },
    });
  })),

  http.get(`${API}/devices/:deviceId/runs`, route(({ params, request }) => {
    assertDevice(params.deviceId);
    const q = query(request);
    const run = getMockRun();
    const status = q.get("status");
    return HttpResponse.json(page(!status || status === run.status ? [run] : [], q));
  })),

  // 4.2 실험
  http.get(`${API}/runs`, route(({ request }) => {
    const q = query(request);
    const run = getMockRun();
    const match = ["device_id", "pack_id", "scenario_id", "status"].every((k) => !q.get(k) || q.get(k) === run[k]);
    return HttpResponse.json(page(match ? [run] : [], q));
  })),

  http.get(`${API}/runs/:runId`, route(({ params }) => {
    assertRun(params.runId);
    return HttpResponse.json(runDetail());
  })),

  http.get(`${API}/runs/:runId/summary`, route(({ params }) => {
    assertRun(params.runId);
    return HttpResponse.json(runSummary());
  })),

  // 4.3 텔레메트리
  http.get(`${API}/runs/:runId/telemetry`, route(async ({ params, request }) => {
    // 시나리오 slow-backfill / backfill-error (셀 상태 창의 telemetry 조회에도 똑같이 적용된다)
    if (restOptions.telemetryDelayMs) await delay(restOptions.telemetryDelayMs);
    if (restOptions.telemetryError) return HttpResponse.json(MOCK_ERROR_BODY, { status: 500 });
    assertRun(params.runId);
    return HttpResponse.json(telemetry(query(request)));
  })),

  // [v0.1 미정의 — 팀 확인 필요] 응답 형태. 목업은 v0.1 대로 샘플을 바로 준다. 실제 Gateway 는 { run_id, item }.
  // 클라이언트(api/cells.js unwrapLatest)가 둘 다 받으므로 확정 전에는 목업을 바꾸지 않는다 (docs/gateway-requests.md).
  http.get(`${API}/runs/:runId/telemetry/latest`, route(({ params }) => {
    assertRun(params.runId);
    const samples = syncToNow();
    return HttpResponse.json(samples[samples.length - 1]);
  })),

  http.get(`${API}/telemetry/aggregate`, route(({ request }) => HttpResponse.json(aggregate(query(request))))),

  // 4.4 이벤트
  http.get(`${API}/events`, route(({ request }) => HttpResponse.json(events(query(request))))),

  // timeline — 실제 Gateway 형태 { run_id, total, items: [{ type, id, timestamp_utc, data }] } (eventRepository.getRunTimeline)
  http.get(`${API}/runs/:runId/timeline`, route(({ params }) => {
    assertRun(params.runId);
    syncToNow();
    const events = mockEvents
      .filter((e) => e.run_id === params.runId)
      .map((e) => ({ type: "event", id: e.event_id, timestamp_utc: e.occurred_at, data: withoutPayload(e) }));
    const preds = mockPredictions({ minutes: 120, limit: 1000 })
      .map((p) => ({ type: "ai_prediction", id: p.prediction_id, timestamp_utc: p.predicted_at, data: p }));
    const items = [...events, ...preds].sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
    return HttpResponse.json({ run_id: params.runId, total: items.length, items });
  })),

  // 4.6 서버 AI 결과 — 팩·셀별 최신 1건씩
  http.get(`${API}/devices/:deviceId/degradation`, route(({ params }) => {
    assertDevice(params.deviceId);
    const items = mockAiResults().degradation;
    return HttpResponse.json({ device_id: DEVICE_ID, count: items.length, items });
  })),

  http.get(`${API}/devices/:deviceId/rul`, route(({ params }) => {
    assertDevice(params.deviceId);
    const items = mockAiResults().rul;
    return HttpResponse.json({ device_id: DEVICE_ID, count: items.length, items });
  })),

  // ⑥ 오토인코더 의심 구간 — { run_id, available, result }
  http.get(`${API}/runs/:runId/anomalies`, route(({ params }) => {
    assertRun(params.runId);
    return HttpResponse.json(mockAnomalies(params.runId));
  })),

  // 엣지 AI 판정 (계약 B) — 최신순
  http.get(`${API}/devices/:deviceId/ai-predictions`, route(({ params, request }) => {
    assertDevice(params.deviceId);
    const q = query(request);
    const limit = parseInt10(q, "limit", { def: 100, min: 1, max: 1000 });
    let items = mockPredictions({ minutes: 240, limit: 1000, includePayload: parseBool(q, "include_payload", false) });
    if (q.get("model_name")) items = items.filter((p) => p.model_name === q.get("model_name"));
    if (q.get("is_anomaly")) items = items.filter((p) => String(p.is_anomaly) === q.get("is_anomaly"));
    return HttpResponse.json({ total: items.length, has_more: items.length > limit, items: items.slice(0, limit) });
  })),

  // 자가진단 (selftest_report_v1)
  http.get(`${API}/devices/:deviceId/health-reports`, route(({ params, request }) => {
    assertDevice(params.deviceId);
    const r = query(request).get("result");
    const items = mockHealthReports().filter((h) => !r || h.result === r).map(withoutPayload);
    return HttpResponse.json({ total: items.length, has_more: false, items });
  })),
  http.get(`${API}/runs/:runId/health-reports`, route(({ params, request }) => {
    assertRun(params.runId);
    const r = query(request).get("result");
    const items = mockHealthReports().filter((h) => h.run_id === params.runId && (!r || h.result === r))
      .map(withoutPayload);
    return HttpResponse.json({ total: items.length, has_more: false, items });
  })),
  http.get(`${API}/health-reports/:hash`, route(({ params }) => {
    const h = mockHealthReports().find((x) => x.report_hash === params.hash);
    if (!h) throw notFound("report_hash", params.hash);
    return HttpResponse.json(h);
  })),

  // 운영 지표 (계약 G)
  http.get(`${API}/system/metrics`, () => HttpResponse.json(mockSystemMetrics())),

  // 모델 레지스트리 · OTA (계약 A)
  http.get(`${API}/models`, () => HttpResponse.json(mockModels())),
  http.get(`${API}/devices/:deviceId/ota/deployments`, route(({ params }) => {
    assertDevice(params.deviceId);
    return HttpResponse.json(mockOtaDeployments());
  })),
  http.get(`${API}/ota/targets/:model`, route(({ params, request }) => {
    const t = mockOtaTarget(params.model, query(request).get("current_version"));
    if (!t) throw notFound("model_name", params.model);   // 배포 대상 없음
    return HttpResponse.json(t);
  })),

  // MLOps 프록시 (/mlops/*) — train/jobs 는 503 으로 일부 기능이 꺼진 상황을 보인다
  http.get(`${API}/mlops/*`, ({ request }) => {
    const path = new URL(request.url).pathname.split("/mlops/")[1];
    const body = mockMlops(path);
    return body
      ? HttpResponse.json(body)
      : HttpResponse.json({ error: { code: "UPSTREAM_UNAVAILABLE", message: "MLOps 서버에 연결할 수 없습니다. (목업)" } }, { status: 503 });
  }),
];
