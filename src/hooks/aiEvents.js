// fault_event → 화면에 보일 AI 판정·차단 알림 (null 이면 AI 와 무관한 이벤트)

export const FAULT_LABELS = {
  LEAK: "누설 (자기방전)",
  HEAT: "과열",
  ESR: "내부저항 증가",
  ANOMALY: "이상 징후",
  NONE: "",
};

export const MATCH_LABELS = {
  injected: "주입한 고장과 일치",
  balance: "밸런싱 방전 (예상된 신호)",
  none: "주입 없음 — 실제 이상 또는 오탐",
};

// 엣지 이름(classifier, load_esr)과 게이트웨이 이름(fault_classifier, load_classifier)을 둘 다 받는다 (계약 A).
// 서버 AI(MLOps) 모델 이름도 같이 둔다.
export const MODEL_LABELS = {
  residual: "잔차 이상탐지 ②",
  classifier: "고장 분류기 ③",
  fault_classifier: "고장 분류기 ③",
  load_esr: "부하 ESR 판정",
  load_classifier: "부하 ESR 판정",
  degradation: "열화 추정 ④",
  rul: "잔여 수명 예측 ⑤",
  anomaly: "구간 이상탐지 ⑥",
};

// 엣지 이름 → 게이트웨이 이름 (OTA·레지스트리 조회용)
export const EDGE_TO_GATEWAY = { residual: "residual", classifier: "fault_classifier", load_esr: "load_classifier" };
export const GATEWAY_MODELS = ["residual", "fault_classifier", "load_classifier"];

/** 모델 이름 → 화면 이름. 모르는 이름은 그대로 */
export const modelLabel = (name) => MODEL_LABELS[name] ?? name ?? "--";

/** "fault_classifier-v3" → "v3" (게이트웨이 버전 문자열에서 모델 이름 접두어를 뗀다) */
export function shortVersion(version, name) {
  if (!version) return null;
  const v = String(version);
  for (const n of [name, EDGE_TO_GATEWAY[name]].filter(Boolean)) {
    if (v.startsWith(`${n}-`)) return v.slice(n.length + 1);
  }
  return v;
}

export const STAGE_LABELS = { residual: "② 잔차", classifier: "③ 분류", load_check: "부하 판정" };

/**
 * ai_prediction_v1 (WS data) 또는 GET ai-predictions 의 행 → 화면용 객체.
 * 행에 없는 선택 필드(cell_id, stage, match, …)는 payload 에서 읽는다.
 */
export function normalizePrediction(row) {
  if (!row || typeof row !== "object") return null;
  const p = row.payload && typeof row.payload === "object" ? row.payload : row;
  const pick = (k) => row[k] ?? p[k] ?? null;
  return {
    id: pick("prediction_id"),
    at: pick("predicted_at"),
    runId: pick("run_id"),
    model: pick("model_name"),
    version: pick("model_version"),
    isAnomaly: Boolean(pick("is_anomaly")),
    score: pick("anomaly_score"),
    probability: pick("probability"),
    faultType: pick("predicted_fault_type") ?? pick("fault_type"),
    cell: pick("cell_id"),
    stage: pick("stage"),
    match: pick("match"),
    protection: pick("protection_requested"),
    event: pick("event"),   // detected | cleared
    scores: pick("scores"),
  };
}

const fault = (t) => FAULT_LABELS[t] ?? t ?? "";

/**
 * @param p fault_event_v1 payload (WS data 또는 REST item.payload)
 * @returns {{ id, at, level: "critical"|"warning"|"info", kind: "cutoff"|"trip"|"detect",
 *            title, body, cell, faultType, model, version, match, scores, details } | null}
 */
export function classifyEvent(p) {
  if (!p || typeof p !== "object") return null;
  const d = p.details ?? {};
  const base = {
    id: p.event_id,
    at: p.occurred_at,
    cell: p.cell_id ?? d.cell ?? null,
    faultType: p.fault_type,
    model: d.model ?? null,
    version: d.version ?? null,
    match: d.match ?? null,
    scores: d.scores ?? null,
    details: d,
  };
  const cellText = base.cell ? `Cell ${base.cell}` : "팩";

  if (p.event_type === "TRIPPED" && (d.cause === "AI_CUTOFF" || d.cause === "AI_PROTECT")) {
    const lat = d.detect_latency_s != null ? ` · 주입 후 ${d.detect_latency_s}s 만에 탐지` : "";
    return {
      ...base, level: "critical", kind: "cutoff",
      title: `AI 판정으로 배터리 차단 — ${cellText} ${fault(p.fault_type)}`,
      body: `${MODEL_LABELS[d.model] ?? d.model ?? "AI"} ${d.version ?? ""}${lat} · ${d.cause === "AI_PROTECT" ? "잔차 이상 확정 → 엣지가 시험을 멈추고 출력을 껐습니다" : "Nano 가 모든 출력을 즉시 차단(HOST_TRIP)"}`,
    };
  }
  if (p.event_type === "TRIPPED") {
    return {
      ...base, level: "critical", kind: "trip",
      title: `펌웨어 보호 차단 — ${d.reason ?? "TRIP"}`,
      body: "Nano 펌웨어 안전 한계에 걸려 충방전이 차단되었습니다",
    };
  }
  if (p.event_type === "OBSERVABLE" && d.source === "edge_ai") {
    return {
      ...base, level: d.match === "balance" ? "info" : "warning", kind: "detect",
      title: `엣지 AI 고장 탐지 — ${cellText} ${fault(p.fault_type)}`,
      body: `${MODEL_LABELS[d.model] ?? d.model ?? "AI"} ${d.version ?? ""} · ${MATCH_LABELS[d.match] ?? d.match ?? ""}`,
    };
  }
  // 고장 주입 시작 (Nano 가 히터·누설·직렬저항을 켰다). 밸런싱용 누설 방전은 고장이 아니라서 뺀다
  if (p.event_type === "COMMANDED" && INJECT_LABELS[p.fault_type]) {
    if (p.fault_type === "LEAK" && String(d.phase ?? "").startsWith("balance")) return null;
    return {
      ...base, level: "info", kind: "inject",
      title: `고장 발생 — ${cellText} ${INJECT_LABELS[p.fault_type]}`,
      body: "하드웨어에 실제 고장을 주입했습니다. AI 가 판정하는지 지켜봅니다",
    };
  }
  if (p.event_type === "RESET") {
    return { ...base, level: "info", kind: "reset", title: "차단 해제 — 다시 운전 가능", body: "Nano 트립을 리셋했습니다" };
  }
  return null;
}

// 주입되는 실제 고장 (하드웨어 동작 기준 이름)
export const INJECT_LABELS = {
  HEAT: "과열 (히터 가열)",
  LEAK: "누설 (방전 저항 연결)",
  ESR: "내부저항 증가 (직렬 저항 연결)",
};

/** 점수 한 줄 — { prob: 0.99 } / { score, score_v, score_t } / { z } */
export function scoreText(scores) {
  if (!scores) return "";
  const parts = [];
  if (scores.prob != null) parts.push(`확률 ${(scores.prob * 100).toFixed(1)}%`);
  if (scores.score != null) parts.push(`점수 ${Number(scores.score).toFixed(2)}`);
  if (scores.z != null) parts.push(`z ${Number(scores.z).toFixed(1)}`);
  return parts.join(" · ");
}

export function timeText(iso) {
  if (!iso) return "--";
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleString("ko-KR", { hour12: false });
}
