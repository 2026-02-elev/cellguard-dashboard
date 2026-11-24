/** timestamp_utc → epoch ms. 문자열 표기 차이(".000Z" 유무 등)와 무관하게 같은 시각이면 같은 키 */
export const sampleKey = (s) => Date.parse(s?.timestamp_utc);

/**
 * 실시간 그래프용 시계열 병합.
 * - 키: timestamp_utc (ms). 같은 시각이 이미 있으면 먼저 들어온 쪽을 유지한다 (중복 제거).
 * - 결과는 항상 시각순이고, 가장 최신 샘플 기준 windowSec 밖은 버린다.
 * - 입력 순서와 무관하게 같은 결과가 나온다. 그래서 WS 가 먼저 흐르고 REST 백필이 늦게 와도
 *   경계에서 샘플이 빠지거나 겹치지 않는다.
 */
export function mergeSeries(prev, incoming, windowSec) {
  if (!incoming?.length) return prev;
  const windowMs = windowSec * 1000;

  // 빠른 경로: 실시간 1건이 마지막보다 뒤에 오는 평상시
  if (incoming.length === 1 && prev.length) {
    const k = sampleKey(incoming[0]);
    const lastKey = sampleKey(prev[prev.length - 1]);
    if (Number.isFinite(k) && k > lastKey) {
      const next = [...prev, incoming[0]];
      let start = 0;
      while (start < next.length && sampleKey(next[start]) <= k - windowMs) start += 1;
      return start ? next.slice(start) : next;
    }
  }

  const byKey = new Map();
  for (const s of prev) byKey.set(sampleKey(s), s);
  for (const s of incoming) {
    const k = sampleKey(s);
    if (Number.isFinite(k) && !byKey.has(k)) byKey.set(k, s);
  }
  const keys = [...byKey.keys()].sort((a, b) => a - b);
  const newest = keys[keys.length - 1];
  return keys.filter((k) => k > newest - windowMs).map((k) => byKey.get(k));
}
