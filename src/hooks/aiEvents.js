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

export const MODEL_LABELS = {
  residual: "잔차 이상탐지",
  classifier: "고장 분류기",
  load_esr: "부하 ESR 판정",
};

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

  if (p.event_type === "TRIPPED" && d.cause === "AI_CUTOFF") {
    const lat = d.detect_latency_s != null ? ` · 주입 후 ${d.detect_latency_s}s 만에 탐지` : "";
    return {
      ...base, level: "critical", kind: "cutoff",
      title: `AI 판정으로 배터리 차단 — ${cellText} ${fault(p.fault_type)}`,
      body: `${MODEL_LABELS[d.model] ?? d.model ?? "AI"} ${d.version ?? ""}${lat} · Nano 가 모든 출력을 즉시 차단(HOST_TRIP)`,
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
  return null;
}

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
