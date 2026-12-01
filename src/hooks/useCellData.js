import { useEffect, useRef, useState } from "react";
import { getTelemetry, getRunSummary, getRun, getLatestTelemetry } from "../api/cells";
import { isOkSample, judgeCells, tripInfo } from "./cellStatus";
import { errorText } from "./usePolling";

const CELL_COUNT = 4;
const POLL_MS = 10000;   // 장기 그래프라 2초 폴링은 과하다. 10초 권장

/** 명세서 2.1 — 배열(길이 4) + 품질 필드를 셀 단위 객체로 푼다 */
export function normalizeCells(sample) {
  const v = sample?.cell_voltage_v ?? [];
  const t = sample?.cell_temperature_c ?? [];
  const tq = sample?.temperature_quality ?? [];
  return Array.from({ length: CELL_COUNT }, (_, i) => ({
    cellId: i + 1,
    voltage: v[i] ?? null,          // 명세서 1.4 — 결측은 null, 0 금지
    temperature: t[i] ?? null,
    temperatureQuality: tq[i] ?? null,
    voltageQuality: sample?.voltage_quality ?? null,
    recordStatus: sample?.record_status ?? null,
  }));
}

/**
 * 셀 상세 창 — DB 기반 장기 조회.
 * 개요 창은 이 훅을 쓰지 않는다 (useRealtimeTelemetry 사용).
 * 항상 진짜 API 만 부른다. 목업 여부는 .env 의 VITE_USE_MOCK(MSW)이 결정하며 훅은 모른다.
 */
export function useCellData(runId, { pollMs = POLL_MS } = {}) {
  const [cells, setCells] = useState([]);
  const [summary, setSummary] = useState(null);   // 4.2 GET /runs/{id}/summary
  const [run, setRun] = useState(null);           // 4.2 GET /runs/{id} — sample_count 등은 여기 있다
  const [trip, setTrip] = useState(null);         // tripInfo() — TRIPPED 배너
  const [stale, setStale] = useState(false);
  const [latest, setLatest] = useState(null);     // 최신 raw 샘플 (팩 전류 표시용)
  const [error, setError] = useState(null);       // 마지막 실패 메시지 — 숨기지 않고 화면에 보인다
  const [loading, setLoading] = useState(true);
  const failCount = useRef(0);
  const tripRef = useRef(null);                   // 마지막으로 확인된 TRIPPED 상태 (결측 슬롯일 때 유지)

  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    tripRef.current = null;

    const tick = async () => {
      try {
        const [telRes, sumRes, runRes, latestRes] = await Promise.all([
          // 카드에는 마지막 항목만 쓴다. from 없이 limit 만 주면 가장 오래된 쪽부터 오므로
          // (과거가 길면 수 시간 전 값이 "최신"으로 보인다) 최근 1분으로 좁힌다.
          // to 는 마지막으로 "완결된" 10초 묶음까지. 진행 중인 묶음은 샘플 2~3개뿐이라
          // 품질 불량 3초가 다수가 되어 모든 셀이 "경고"로 뜨는 오탐이 생긴다.
          getTelemetry(runId, {
            from: new Date(Date.now() - 60e3).toISOString(),
            to: new Date(Math.floor(Date.now() / 1e4) * 1e4 - 1).toISOString(),
            resolution: "10s", limit: 500,
          }),
          getRunSummary(runId),
          getRun(runId),
          // 10s 묶음에는 controller_state·trip_reason 이 없다 → TRIPPED 는 최신 raw 샘플로 본다 (4.3)
          getLatestTelemetry(runId),
        ]);
        if (cancelled) return;
        const items = telRes.data.items ?? [];
        const last = items[items.length - 1];
        // 최신 샘플이 결측 슬롯이면 상태를 알 수 없으므로 이전 TRIPPED 판단을 유지한다
        // latestRes.data 는 getLatestTelemetry 가 {item} 래핑을 풀어 둔 샘플이다 (api/cells.js unwrapLatest)
        const latest = latestRes.data;
        if (isOkSample(latest)) tripRef.current = tripInfo(latest);
        setTrip(tripRef.current);
        setCells(judgeCells(normalizeCells(last), { trip: tripRef.current }));
        setSummary(sumRes.data);
        setRun(runRes.data);
        failCount.current = 0;
        setStale(false);
        setLatest(isOkSample(latest) ? latest : null);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(errorText(e));
        failCount.current += 1;
        if (failCount.current >= 3) setStale(true);   // NFR-02
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    tick();
    const timer = setInterval(tick, pollMs);
    return () => { cancelled = true; clearInterval(timer); };
  }, [runId, pollMs]);

  return { cells, summary, run, trip, stale, loading, error, latest };
}
