// 셀 상태 판정 — 개요 창·셀 상태 창 공용. 판정 결과와 함께 "왜" 를 문장으로 돌려준다 (화면에 그대로 표시).
//
// 배지(status)는 "셀 상태", 품질 플래그는 "측정 신뢰도"다. 둘을 섞지 않는다.
//   - 품질 불량(voltage_quality / temperature_quality ≠ VALID)은 배지를 바꾸지 않는다. qualityIssues 로 따로 돌려준다.
//     (ADR-006: 센서 품질이 불확실하면 관련 동작을 금지할 뿐 "이상"으로 판정하지 않는다)
//   - 대신 품질이 VALID 가 아닌 값은 판정에 쓰지 않는다 (명세 1.4 "품질이 나쁘면 관련 동작 금지").
//     전압 품질 불량이면 그 셀의 전압 규칙을 건너뛰고, 다른 셀의 상대 비교 기준값에서도 뺀다. 온도도 같다.
//
// 규칙 (위에서부터 모두 검사하고, 가장 나쁜 상태를 쓴다)
//   0. 값 없음(전압·온도 null, 품질 MISSING 으로 값이 없는 경우 포함) → unknown
//   1. 품질 플래그 → 배지 영향 없음. reasons 에 "… — 판정 제외" 문구, qualityIssues 에 기록
//   2. 절대 온도                          → 40 °C 이상 warning, 45 °C 이상 abnormal
//   3. 셀 간 상대 비교 (추가 규칙)         → 다른 셀 평균 대비
//        온도  +5 °C 이상 warning, +10 °C 이상 abnormal
//        전압  -0.05 V 이상 낮으면 warning, -0.10 V 이상 abnormal
//      같은 팩·같은 전류를 받는 셀끼리 비교하므로 충방전에 따른 공통 변화는 상쇄되고,
//      한 셀만 벗어나는 열화 초기 신호를 절대 임계값보다 먼저 잡는다.
//      (ADR-006 의 등가회로 잔차 + EWMA 가 들어오기 전까지의 단순 대용이다. 잔차가 오면 그쪽으로 바꾼다)
//   4. TRIPPED (controller_state / trip_reason) → 팩 단위 배너. 원인 셀을 특정할 수 있으면 그 셀을 abnormal
//
// [v0.1 미정의 — 팀 확인 필요] 아래 임계값은 v0.1 에 없다 (절대 온도 40/45 도 확정 전, 셀 간 편차 기준은 아예 없음).
export const THRESHOLDS = {
  tempWarnC: 40,
  tempAbnormalC: 45,
  relTempWarnC: 5,
  relTempAbnormalC: 10,
  relVoltWarnV: 0.05,
  relVoltAbnormalV: 0.10,
  minPeers: 2,   // 비교할 다른 셀이 2개 이상일 때만 상대 비교 (결측으로 1개만 남으면 그 셀과 1:1 비교가 된다)
};

// [v0.1 미정의 — 팀 확인 필요] trip_reason 문자열 목록. 팀이 펌웨어 trip 코드표를 정하면 여기를 갱신한다.
// cause: TRIPPED 원인 셀을 고르는 방법. 없으면 배너만 띄운다.
export const TRIP_REASONS = {
  OVER_TEMPERATURE: { label: "과온도", cause: "max_temperature" },
  // 엣지(라즈베리파이)가 TRIP 명령을 보낸 경우 — 시연모드에서 AI 가 고장을 검출해 차단할 때 이 사유가 온다
  HOST_TRIP: { label: "엣지 AI 차단", cause: null },
};

const RANK = { normal: 0, unknown: 1, warning: 2, abnormal: 3 };
const worse = (a, b) => (RANK[b] > RANK[a] ? b : a);
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const isValid = (q) => q == null || q === "VALID";   // 품질 필드가 없으면(예: 집계 응답) 막지 않는다

/** 셀의 품질 불량 목록 [{ field: "voltage"|"temperature", quality }] */
function qualityIssuesOf(c) {
  const out = [];
  if (!isValid(c.voltageQuality)) out.push({ field: "voltage", quality: c.voltageQuality });
  if (!isValid(c.temperatureQuality)) out.push({ field: "temperature", quality: c.temperatureQuality });
  return out;
}
const usableV = (c) => (c.voltage != null && isValid(c.voltageQuality) ? c.voltage : null);
const usableT = (c) => (c.temperature != null && isValid(c.temperatureQuality) ? c.temperature : null);

/** 카드 품질 줄 문구: "품질: 전압 AREF_INVALID" */
export function qualityText(issues) {
  if (!issues?.length) return "";
  return `품질: ${issues.map((q) => `${q.field === "voltage" ? "전압" : "온도"} ${q.quality}`).join(" / ")}`;
}

// [v0.1 미정의 — 팀 확인 필요] "트립 아님" 을 뜻하는 값. 엣지·펌웨어 담당자와 정해야 한다.
// v0.1 2.1 은 trip_reason 을 string|null 로만 정했고, 실제 Gateway(mockHardware_v2) 는 정상 시 "NONE" 을 보낸다.
// 우리 목업은 null 을 보낸다. 확정 전까지 둘 다 정상으로 본다.
const NO_TRIP_REASONS = new Set(["", "NONE"]);
// controller_state 가 이 값이면 trip_reason 이 남아 있어도 트립이 아니다 (상태기계가 정상이라고 말하는 쪽을 믿는다).
// "NORMAL" 은 Gateway(mockHardware_v2), CHARGING/DISCHARGING 은 우리 목업 값이다. 값 목록은 README "팀 확인 필요" #2.
const NORMAL_CONTROLLER_STATES = new Set(["NORMAL", "CHARGING", "DISCHARGING"]);

/** "NONE"·빈 문자열·null → null. 그 외 문자열은 그대로 */
const meaningfulReason = (r) => (r == null || NO_TRIP_REASONS.has(r) ? null : r);

/**
 * 샘플의 TRIPPED 상태. 아니면 null.
 *  - controller_state === "TRIPPED" → 트립 (reason 이 "NONE" 이면 reason 은 null)
 *  - controller_state 가 정상 상태 목록에 있으면 → 트립 아님
 *  - 그 밖(상태가 없거나 모르는 값)은 의미 있는 trip_reason 이 있을 때만 트립
 */
export function tripInfo(sample) {
  if (!sample) return null;
  const reason = meaningfulReason(sample.trip_reason);
  const state = sample.controller_state ?? null;
  const tripped = state === "TRIPPED" || (!NORMAL_CONTROLLER_STATES.has(state) && reason != null);
  if (!tripped) return null;
  return { reason, label: TRIP_REASONS[reason]?.label ?? null, cause: TRIP_REASONS[reason]?.cause ?? null };
}

/** 배너 문구: "TRIPPED — OVER_TEMPERATURE (과온도)" */
export function tripText(trip) {
  if (!trip) return "";
  return `TRIPPED${trip.reason ? ` — ${trip.reason}` : ""}${trip.label ? ` (${trip.label})` : ""}`;
}

/**
 * normalizeCells() 결과 → 셀마다 { ...cell, status, reasons: string[], qualityIssues }.
 * status 는 품질과 무관하다. qualityIssues 는 배지와 별개로 화면에 표시한다.
 * trip 은 tripInfo() 결과 (없으면 null).
 */
export function judgeCells(cells, { trip = null, th = THRESHOLDS } = {}) {
  const judged = cells.map((c) => {
    const reasons = [];
    let status = "normal";
    const flag = (s, why) => { status = worse(status, s); reasons.push(why); };
    const qualityIssues = qualityIssuesOf(c);

    if (c.voltage == null || c.temperature == null) {
      return { ...c, status: "unknown", qualityIssues, reasons: [c.recordStatus === "MISSING_TELEMETRY" ? "수신 결측 슬롯" : "측정값 없음"] };
    }
    // 품질 불량: 문구만 남기고 상태는 올리지 않는다. 해당 값은 아래 판정에서 빠진다
    for (const q of qualityIssues) reasons.push(`${q.field === "voltage" ? "전압" : "온도"} 품질 ${q.quality} — ${q.field === "voltage" ? "전압" : "온도"} 판정 제외`);
    const T = usableT(c), V = usableV(c);

    if (T != null && T >= th.tempAbnormalC) flag("abnormal", `온도 ${T.toFixed(1)}°C ≥ ${th.tempAbnormalC}°C`);
    else if (T != null && T >= th.tempWarnC) flag("warning", `온도 ${T.toFixed(1)}°C ≥ ${th.tempWarnC}°C`);

    const peers = cells.filter((o) => o.cellId !== c.cellId);
    const peerT = peers.map(usableT).filter((v) => v != null);
    if (T != null && peerT.length >= th.minPeers) {
      const d = T - mean(peerT);
      if (d >= th.relTempAbnormalC) flag("abnormal", `다른 셀보다 ${d.toFixed(1)}°C 높음`);
      else if (d >= th.relTempWarnC) flag("warning", `다른 셀보다 ${d.toFixed(1)}°C 높음`);
    }
    const peerV = peers.map(usableV).filter((v) => v != null);
    if (V != null && peerV.length >= th.minPeers) {
      const d = mean(peerV) - V;
      if (d >= th.relVoltAbnormalV) flag("abnormal", `다른 셀보다 ${d.toFixed(3)}V 낮음`);
      else if (d >= th.relVoltWarnV) flag("warning", `다른 셀보다 ${d.toFixed(3)}V 낮음`);
    }
    return { ...c, status, reasons, qualityIssues };
  });

  // TRIPPED 원인 셀 (과온도면 가장 뜨거운 셀)
  if (trip?.cause === "max_temperature") {
    const hottest = judged.filter((c) => c.temperature != null).sort((a, b) => b.temperature - a.temperature)[0];
    if (hottest) {
      hottest.status = "abnormal";
      hottest.tripped = true;
      hottest.reasons = [`${tripText(trip)} 원인 셀 (최고 온도)`, ...hottest.reasons];
    }
  }
  return judged;
}

/**
 * 측정값이 있는 샘플인가. REST 응답은 record_status 로 결측 슬롯을 표시하지만,
 * 실시간(WS) 샘플은 엣지가 보낸 그대로라 record_status 가 없다 — 없으면 정상 샘플로 본다.
 * (예전에는 "OK" 만 받아서 WS 로 온 TRIPPED 샘플을 모두 버렸고, 개요 차단 배너가 뜨지 않았다)
 */
export const isOkSample = (s) => s != null && (s.record_status == null || s.record_status === "OK");

/** series(시각순)에서 마지막 OK 샘플. 결측 슬롯 1초 때문에 TRIPPED 배너가 깜빡이지 않게 쓴다 */
export function lastOkSample(series) {
  for (let i = series.length - 1; i >= 0; i -= 1) if (isOkSample(series[i])) return series[i];
  return null;
}
