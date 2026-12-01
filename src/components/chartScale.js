// 시계열 차트의 축·구간 계산 (순수 함수). x축 로직은 이 파일에만 둔다.
// 화면 표시는 KST, 데이터(timestamp_utc)는 UTC 그대로 — 변환은 라벨 문자열을 만들 때만 한다 (v0.1 1.4).

export const KST_OFFSET_MS = 9 * 3600 * 1000;   // 한국은 서머타임이 없어 고정 +09:00
const MAX_TICKS = 6;

const REL_STEPS_S = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const ABS_STEPS_MS = [
  ...[1, 2, 5, 10, 15, 30].map((s) => s * 1e3),
  ...[1, 2, 5, 10, 15, 30].map((m) => m * 6e4),
  ...[1, 2, 3, 4, 6, 12, 24].map((h) => h * 36e5),
];

/** UTC epoch ms → KST "HH:mm" 또는 "HH:mm:ss" */
export function formatKst(ms, withSeconds) {
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(11, withSeconds ? 19 : 16);
}

/** UTC epoch ms(또는 ISO 문자열) → KST "MM-DD HH:mm:ss". 이벤트 목록·카드의 시각 표시용 */
export function formatKstDateTime(t) {
  const ms = typeof t === "number" ? t : Date.parse(t ?? "");
  if (!Number.isFinite(ms)) return "--";
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(5, 19).replace("T", " ");
}

/**
 * x축 눈금 [{ t: epoch ms, label }] — 최대 MAX_TICKS 개.
 * - relative: 오른쪽 끝(to)을 "지금"으로, 거기서 step 만큼 앞으로. "-5분 … -1분, 지금" / "-30s"
 *   (눈금이 데이터와 함께 흘러가지 않고 제자리에 있다)
 * - absolute: KST 기준 정각 경계(2분·15분·1시간…)에 맞춘다. 기간이 15분 이하면 초까지 표시.
 */
export function timeTicks({ mode, from, to }) {
  const span = to - from;
  if (!(span > 0)) return [];

  if (mode === "relative") {
    const spanS = span / 1000;
    const step = REL_STEPS_S.find((s) => Math.floor(spanS / s) + 1 <= MAX_TICKS) ?? REL_STEPS_S.at(-1);
    const ticks = [];
    for (let s = Math.floor(spanS / step) * step; s >= 0; s -= step) {
      const label = s === 0 ? "지금" : step % 60 === 0 ? `-${s / 60}분` : `-${s}s`;
      ticks.push({ t: to - s * 1000, label });
    }
    return ticks;
  }

  const withSeconds = span <= 15 * 6e4;
  for (const step of ABS_STEPS_MS) {
    const first = Math.ceil((from + KST_OFFSET_MS) / step) * step - KST_OFFSET_MS;
    const n = first > to ? 0 : Math.floor((to - first) / step) + 1;
    if (n <= MAX_TICKS) {
      return Array.from({ length: n }, (_, i) => {
        const t = first + i * step;
        return { t, label: formatKst(t, withSeconds) };
      });
    }
  }
  return [];
}

/**
 * y축: 1·2·5 단위의 보기 좋은 눈금. 소수 자릿수는 눈금 간격에서 정한다
 * (1.630~1.635V 이면 간격 0.002 → 소수 3자리 → 1.630 / 1.632 / 1.634 / 1.636 처럼 서로 다르다).
 */
export function valueTicks(min, max, target = 4, minSpan = 0) {
  // 값이 측정 분해능(전압 ADC 한 단계 약 8.5 mV) 몇 칸 안에서만 움직이면 축이 그 잡음에 맞춰 확대되어
  // 계단 한 칸이 그래프를 가로지르는 큰 변동처럼 보인다. 범위가 minSpan 보다 좁으면 가운데를 기준으로 minSpan 까지 넓힌다.
  if (minSpan > 0 && max - min < minSpan) {
    const mid = (min + max) / 2;
    min = mid - minSpan / 2;
    max = mid + minSpan / 2;
  }
  if (min === max) {
    const pad = Math.abs(min) * 0.001 || 0.001;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const ticks = [];
  for (let i = 0; lo + i * step <= hi + step * 1e-6; i += 1) ticks.push(lo + i * step);
  // 부동소수점 오차(1.6300000000000001 등)로 데이터가 축 밖에 걸리지 않게 범위는 데이터를 반드시 포함
  return { lo: Math.min(lo, min), hi: Math.max(hi, max), ticks, decimals };
}

/** 샘플 간격의 중앙값 × 2.5 를 넘는 시간 공백은 "데이터 없음"으로 보고 선을 끊는다 */
export function gapThresholdMs(times) {
  if (times.length < 2) return Infinity;
  const d = [];
  for (let i = 1; i < times.length; i += 1) d.push(times[i] - times[i - 1]);
  d.sort((a, b) => a - b);
  return d[Math.floor(d.length / 2)] * 2.5;
}

/**
 * [{ t, v }] (시각순, v 는 null 가능) → 끊긴 구간들 [[{t,v}, …], …].
 * v 가 null 이거나(MISSING_TELEMETRY 슬롯·셀 결측) 시간 공백이 maxGapMs 를 넘으면 새 구간을 시작한다.
 * 0 으로 메우지 않는다. 길이 1 인 구간은 차트가 점(circle)으로 그린다.
 */
export function splitSegments(points, maxGapMs) {
  const segments = [];
  let cur = [];
  let prevT = null;
  for (const p of points) {
    if (p.v == null || !Number.isFinite(p.v)) {
      if (cur.length) segments.push(cur);
      cur = [];
      prevT = p.t;
      continue;
    }
    if (cur.length && prevT != null && p.t - prevT > maxGapMs) {
      segments.push(cur);
      cur = [];
    }
    cur.push(p);
    prevT = p.t;
  }
  if (cur.length) segments.push(cur);
  return segments;
}
