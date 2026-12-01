// 개발용 목업(vite dev + VITE_USE_MOCK=true 에서만 번들된다) — 계약 A·B·G 의 새 API 응답을 흉내 낸다.
//   엣지 AI 판정(ai_prediction_v1), 자가진단(selftest_report_v1), 오토인코더 의심 구간,
//   운영 지표(/system/metrics), 모델 레지스트리·OTA, MLOps 프록시(/mlops/*)
// 값은 시각으로부터 결정적으로 만든다(새로고침해도 비슷한 화면).
import { DEVICE_ID, PACK_ID, RUN_ID } from "../api/mockData";

const MIN = 60e3;
const iso = (ms) => new Date(ms).toISOString();

// ── 엣지 AI 판정 ───────────────────────────────────────────
const VERSIONS = { residual: "residual-v5", fault_classifier: "fault_classifier-v3", load_classifier: "load_classifier-v2" };

/** k 번째 분(epoch 분)의 판정 — 15분 주기로 셀 3 ESR 탐지 → 차단 요청 → 해제 */
function predictionAt(k) {
  const phase = k % 15;
  const at = k * MIN;
  const model = phase % 3 === 0 ? "fault_classifier" : phase % 3 === 1 ? "residual" : "load_classifier";
  const anomalous = phase >= 5 && phase <= 8;
  const detected = phase === 5;
  const cleared = phase === 9;
  const score = anomalous ? 0.82 + 0.03 * Math.sin(k) : 0.08 + 0.04 * Math.abs(Math.sin(k * 1.3));
  const base = {
    schema_version: "ai_prediction_v1",
    prediction_id: `pred-${k}-${model}`,
    device_id: DEVICE_ID,
    run_id: RUN_ID,
    pack_id: PACK_ID,
    predicted_at: iso(at),
    model_name: model,
    model_version: VERSIONS[model],
    is_anomaly: anomalous,
    anomaly_score: Math.round(score * 1000) / 1000,
    predicted_fault_type: anomalous ? (model === "residual" ? "ANOMALY" : "ESR") : "NONE",
    cell_id: anomalous ? 3 : null,
    stage: model === "residual" ? "residual" : model === "fault_classifier" ? "classifier" : "load_check",
    probability: model === "fault_classifier" ? Math.round((anomalous ? 0.91 : 0.95) * 100) / 100 : null,
    scores: model === "fault_classifier" ? { NONE: anomalous ? 0.05 : 0.95, ESR: anomalous ? 0.91 : 0.03, LEAK: 0.02, HEAT: 0.02 } : null,
    match: anomalous ? "injected" : "none",
    protection_requested: phase === 6,   // ③ 분류기가 확정한 뒤 차단 요청
    event: detected ? "detected" : cleared ? "cleared" : null,
  };
  return base;
}

/** 최근 minutes 분의 판정, 최신순. GET /devices/{id}/ai-predictions 행 형태(+payload) */
export function mockPredictions({ minutes = 180, limit = 300, includePayload = true, now = Date.now() } = {}) {
  const last = Math.floor(now / MIN);
  const rows = [];
  for (let k = last; k > last - minutes && rows.length < limit; k--) {
    const p = predictionAt(k);
    const row = { ...p };
    for (const k of ["schema_version", "scores", "match"]) delete row[k];   // DB 행에 없는 칸
    rows.push({ ...row, received_at: iso(k * MIN + 400), ...(includePayload ? { payload: p } : {}) });
  }
  return rows;
}

/** WS ai 토픽용: 지금 분의 판정 1건 (ai_prediction_v1 그대로) */
export const currentPrediction = (now = Date.now()) => predictionAt(Math.floor(now / MIN));

// ── 자가진단 ───────────────────────────────────────────────
const hash = (n) => (n.toString(16).padStart(8, "0") + "c0ffee").repeat(5).slice(0, 64);

export function mockHealthReports(now = Date.now()) {
  const sixH = 6 * 36e5;
  const last = Math.floor(now / sixH) * sixH;
  return Array.from({ length: 8 }, (_, i) => {
    const start = last - i * sixH;
    const result = i === 2 ? "WARN" : i === 5 ? "FAIL" : "PASS";
    return {
      report_hash: hash(start / 1000),
      device_id: DEVICE_ID,
      run_id: i < 4 ? RUN_ID : "run-20261117-001",
      started_at: iso(start),
      finished_at: iso(start + 4200),
      result,
      received_at: iso(start + 5000),
      payload: {
        schema_version: "selftest_report_v1",
        device_id: DEVICE_ID,
        started_at: iso(start),
        finished_at: iso(start + 4200),
        result,
        checks: {
          nano_uart: { result: result === "FAIL" ? "FAIL" : "PASS", latency_ms: 18 },
          ads1115: { result: "PASS", channels: 4 },
          ina219: { result: result === "WARN" ? "WARN" : "PASS", current_a: 0.012, note: result === "WARN" ? "오프셋 큼" : undefined },
          relay: { result: "PASS" },
          thermistors: { result: "PASS", max_c: 27.4 },
        },
      },
    };
  });
}

// ── 오토인코더 의심 구간 (⑥) ───────────────────────────────
export function mockAnomalies(runId, now = Date.now()) {
  const analyzed = Math.floor(now / 36e5) * 36e5;
  const threshold = 0.042;
  const segs = [
    [-170, -168, 0.061, 3, [0.12, 0.10, 0.66, 0.12]],
    [-121, -120, 0.049, 3, [0.18, 0.14, 0.52, 0.16]],
    [-64, -61, 0.088, 3, [0.08, 0.07, 0.77, 0.08]],
    [-22, -21.5, 0.046, 1, [0.47, 0.20, 0.18, 0.15]],
  ];
  return {
    run_id: runId,
    available: true,
    result: {
      result_id: `air-ae-${runId}`,
      model_version: "ae-v1.2.0",
      analyzed_at: iso(analyzed),
      pack_id: PACK_ID,
      threshold,
      runs: [runId],
      n_segments: segs.length,
      truncated: false,
      segments: segs.map(([a, b, err, cell, share]) => ({
        run_id: runId,
        start_at: iso(analyzed + a * MIN),
        end_at: iso(analyzed + b * MIN),
        t_start: a * 60,
        t_end: b * 60,
        max_error: err,
        suspect_cell: cell,
        cell_share: share,
      })),
      note: "재구성 오차가 검증셋 99.5 백분위 임계값을 넘은 구간입니다 (목업).",
    },
  };
}

// ── 운영 지표 ──────────────────────────────────────────────
const START = Date.now();
export function mockSystemMetrics(now = Date.now()) {
  const t = now / 1e4;
  return {
    collected_at: iso(now),
    host: {
      loadavg: [0.42 + 0.2 * Math.abs(Math.sin(t)), 0.38, 0.31],
      cpus: 2,
      memory: { total_bytes: 12 * 2 ** 30, available_bytes: (5.1 + 0.3 * Math.sin(t)) * 2 ** 30 },
      disk: { path: "/", total_bytes: 47 * 2 ** 30, available_bytes: 21.4 * 2 ** 30 },
      uptime_s: 9 * 86400 + 3 * 3600,
    },
    process: { rss_bytes: 128 * 2 ** 20, heap_used_bytes: 54 * 2 ** 20, uptime_s: Math.round((now - START) / 1000) + 3 * 3600 },
    services: {
      postgres: { ok: true, latency_ms: 2.1 },
      influx: { ok: true, latency_ms: 4.7 },
      mqtt: { ok: true },
      mlops: { ok: false, status: "timeout", error: "GET /health 2000 ms 초과 (목업)" },
    },
  };
}

// ── 모델 레지스트리 · OTA ──────────────────────────────────
const sha = (s) => [...s].reduce((h, c) => ((h * 31 + c.charCodeAt(0)) >>> 0), 7).toString(16).padStart(8, "0").repeat(8);
const REGISTRY = [
  ["residual", "residual-v5", 41_280, "production"],
  ["residual", "residual-v6", 41_312, "staging"],
  ["fault_classifier", "fault_classifier-v3", 182_004, "production"],
  ["load_classifier", "load_classifier-v2", 9_812, "production"],
];

export function mockModels() {
  const items = REGISTRY.map(([name, ver, size, stage], i) => ({
    model_name: name,
    model_version: ver,
    size_bytes: size,
    sha256_hex: sha(ver),
    registered_at: iso(START - (10 - i) * 864e5),
    metadata: { stage, gate: { passed: stage !== "staging" ? true : null } },
  }));
  return { total: items.length, has_more: false, items };
}

/** GET /ota/targets/{g}?current_version= — 배포 대상이 없으면 404 (계약 A) */
export function mockOtaTarget(g, currentVersion) {
  const target = { residual: "residual-v6", fault_classifier: "fault_classifier-v3" }[g];
  if (!target) return null;
  const m = mockModels().items.find((x) => x.model_version === target);
  return {
    model_name: g,
    current_version: currentVersion,
    update_available: currentVersion !== target,
    target_model: m,
    download_url: currentVersion !== target ? `/api/v1/ota/models/${target}` : null,
  };
}

export function mockOtaDeployments() {
  const items = [
    ["fault_classifier", "fault_classifier-v2", "fault_classifier-v3", "success", 3],
    ["residual", "residual-v5", "residual-v5b", "rolled_back", 4],
    ["residual", "residual-v4", "residual-v5", "success", 5],
    ["load_classifier", null, "load_classifier-v2", "success", 9],
  ].map(([name, prev, ver, status, daysAgo], i) => ({
    deployment_id: `dep-${i + 1}`,
    device_id: DEVICE_ID,
    model_name: name,
    previous_version: prev,
    model_version: ver,
    status,
    deployed_at: iso(START - daysAgo * 864e5),
  }));
  return { total: items.length, has_more: false, items };
}

// ── MLOps 프록시 (/mlops/*) ────────────────────────────────
export function mockMlops(path, now = Date.now()) {
  switch (path) {
    case "scheduler":
      return {
        running: true,
        interval_min: 60,
        last_tick: iso(Math.floor(now / 36e5) * 36e5),
        last_decision: { retrain: false, reasons: ["드리프트 없음"] },
        last_error: null,
      };
    case "monitoring/residual":
      return {
        status: "ok",
        model_version: "residual-v5",
        n_samples: 3600,
        drift: false,
        alarm_rate: [0.004, 0.006, 0.031, 0.005],
        checked_at: iso(Math.floor(now / 36e5) * 36e5),
      };
    case "models":
      return {
        models: REGISTRY.map(([name, ver, , stage]) => ({ name, version: ver, stage })),
      };
    default:
      return null;   // train/jobs → 503 (MLOps 일부 기능이 꺼진 상황 흉내)
  }
}
