// 팩 전류 표시 (INA219, 명세 4.4·5.3 pack_current_a [A]). 없으면 null + current_quality.
// 측정값이 null 이면 "--" 로 보이고, 0 으로 바꾸지 않는다.

const CURRENT_QUALITY_LABELS = {
  VALID: "정상",
  INA219_UNAVAILABLE: "INA219 없음",
  I2C_ERROR: "I²C 오류",
  MISSING: "결측",
  OUT_OF_RANGE: "범위 밖",
};

/** 1.234 → "1.234 A", null → "--" */
export function fmtCurrent(a) {
  return Number.isFinite(a) ? `${a.toFixed(3)} A` : "--";
}

/** current_quality → 짧은 한국어 (VALID 는 표시하지 않으려고 null) */
export function currentQualityText(q) {
  if (!q || q === "VALID") return null;
  return CURRENT_QUALITY_LABELS[q] ?? q;
}
