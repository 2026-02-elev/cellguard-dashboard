import { useEffect, useRef, useState } from "react";
import { wsUrl } from "../api/wsUrl";
import { getTelemetry } from "../api/cells";
import { mergeSeries } from "./mergeSeries";

const WINDOW_SEC = 300;   // 개요 그래프 롤링 윈도우(초) — 5분 확정 (1Hz raw 300포인트)
const CELL_COUNT = 4;
const STALE_MS = 5000;    // NFR-02: 이 시간 동안 수신이 없으면 "수신 중단"

const emptyView = (key, runId) => ({
  key,
  latest: null,                         // 셀 카드 4개용 최신값
  series: [],                           // 실시간 그래프용 (최근 WINDOW_SEC 초, 시각순)
  backfill: runId ? "loading" : "idle", // "idle" | "loading" | "done" | "failed"
});

/**
 * 개요 창 전용 실시간 텔레메트리.
 *
 * 진입하면 (1) 소켓을 열고 (2) 동시에 REST 로 최근 5분을 1회 받아 그래프를 채운다 (백필).
 * WS 백필 메시지는 v0.1 5장에 없으므로 만들지 않는다.
 *
 * REST 는 InfluxDB(4.3), WS 는 PostgreSQL 저장 직후 푸시(3.2)라 가장 최근 몇 초는 REST 에 아직 없을 수 있다.
 * 그래서 "REST 마지막 시각 이후만 WS" 로 자르지 않는다. WS 로 온 샘플은 바로 series 에 쌓고(= 버퍼),
 * REST 응답이 오면 timestamp_utc 를 키로 병합·중복 제거·시각순 정렬한다 (mergeSeries).
 *
 * 백필이 실패해도 실시간은 그대로 돈다. 백필 실패는 stale 이 아니다 (backfill: "failed" 로만 알린다).
 * deviceId / runId 가 바뀌면 series·latest·백필 상태를 초기화한다.
 */
export function useRealtimeTelemetry({ deviceId, runId } = {}) {
  const key = `${deviceId ?? ""}|${runId ?? ""}`;
  const [view, setView] = useState(() => emptyView(key, runId));
  const [connected, setConnected] = useState(false);
  const [stale, setStale] = useState(false);

  // run 이 바뀌면 렌더 중에 바로 초기화한다 (이전 run 의 그래프가 한 프레임도 남지 않게)
  if (view.key !== key) {
    setView(emptyView(key, runId));
    setStale(false);
  }

  const wsRef = useRef(null);
  const retryRef = useRef(0);
  const lastMsgRef = useRef(0);   // 렌더 중 Date.now() 금지 — effect 시작 시 설정한다
  const timerRef = useRef(null);

  useEffect(() => {
    let closed = false;
    // 구독마다 수신 기준 시각을 새로 잡는다 (이전 run 의 마지막 수신 시각으로 판정하지 않게)
    lastMsgRef.current = Date.now();
    retryRef.current = 0;
    // 늦게 도착한 이전 run 의 응답·메시지가 새 run 의 상태를 건드리지 않게 key 로 막는다
    const update = (fn) => setView((v) => (v.key === key ? fn(v) : v));

    const connect = () => {
      if (closed) return;
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        retryRef.current = 0;
        setConnected(true);
        setStale(false);
        lastMsgRef.current = Date.now();
        ws.send(JSON.stringify({
          action: "subscribe",
          topics: ["telemetry"],
          filter: { device_id: deviceId, run_id: runId },
        }));
      };

      ws.onmessage = (e) => {
        if (closed) return;
        lastMsgRef.current = Date.now();
        setStale(false);
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.type !== "telemetry") return;

        const d = msg.data;
        update((v) => ({ ...v, latest: d, series: mergeSeries(v.series, [d], WINDOW_SEC) }));
      };

      ws.onclose = () => {
        // 정리(cleanup)로 닫힌 이전 소켓의 close 가 늦게 와서 새 소켓의 연결 상태를 덮지 않게
        if (closed) return;
        setConnected(false);
        // 지수 백오프: 1s → 2s → 4s … 최대 15s
        const delay = Math.min(1000 * 2 ** retryRef.current, 15000);
        retryRef.current += 1;
        setTimeout(connect, delay);
      };

      ws.onerror = () => { /* onclose 가 이어서 처리한다 */ };
    };

    connect();

    // 백필: 소켓과 동시에 최근 WINDOW_SEC 초를 1회 요청한다
    if (runId) {
      const from = new Date(Date.now() - WINDOW_SEC * 1000).toISOString();
      getTelemetry(runId, { from, resolution: "raw", limit: WINDOW_SEC * 2 })
        .then((res) => {
          if (closed) return;
          const items = res.data?.items ?? [];
          update((v) => ({
            ...v,
            backfill: "done",
            latest: v.latest ?? items[items.length - 1] ?? null,   // 실시간이 아직이면 카드도 채운다
            series: mergeSeries(v.series, items, WINDOW_SEC),
          }));
        })
        .catch(() => {
          if (!closed) update((v) => ({ ...v, backfill: "failed" }));   // stale 로 표시하지 않는다
        });
    }

    // 수신이 끊긴 것처럼 보일 때(소켓은 살아 있는데 데이터가 없을 때) 표시
    timerRef.current = setInterval(() => {
      if (Date.now() - lastMsgRef.current > STALE_MS) setStale(true);
    }, 1000);

    return () => {
      closed = true;
      clearInterval(timerRef.current);
      wsRef.current?.close();   // ← 개요 창을 나가거나 run 이 바뀌면 소켓을 닫는다
      setConnected(false);
    };
  }, [key, deviceId, runId]);

  return {
    latest: view.latest,
    series: view.series,
    backfill: view.backfill,
    connected,
    stale,
    windowSec: WINDOW_SEC,
    cellCount: CELL_COUNT,
  };
}
