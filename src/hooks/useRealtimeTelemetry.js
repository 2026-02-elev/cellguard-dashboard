import { useEffect, useRef, useState } from "react";
import { authedWsUrl, isAuthClose } from "../api/wsUrl";
import { getMe } from "../api/auth";
import { getTelemetry } from "../api/cells";
import { mergeSeries } from "./mergeSeries";

const WINDOW_SEC = 300;   // 개요 그래프 롤링 윈도우(초) — 5분 확정 (1Hz raw 300포인트)
const CELL_COUNT = 4;
const STALE_MS = 5000;    // NFR-02: 이 시간 동안 수신이 없으면 "수신 중단"

// 실시간 소스. v0.1 6.1 "폴링 대비책" — Gateway 에 WS(/api/v1/ws)가 없으면 VITE_WS_MODE=poll 로 REST 주기 조회.
// WS 가 생기면 VITE_WS_MODE=ws (기본값) 로 되돌린다. README "실행 모드" 참고.
export const REALTIME_MODE = import.meta.env.VITE_WS_MODE === "poll" ? "poll" : "ws";
export const POLL_MS = 2000;   // 1초는 과하다 (1Hz 데이터를 1초마다 5분치씩 다시 받게 된다). 2초로 시작

const emptyView = (key, runId) => ({
  key,
  latest: null,                         // 셀 카드 4개용 최신값
  series: [],                           // 실시간 그래프용 (최근 WINDOW_SEC 초, 시각순)
  backfill: runId ? "loading" : "idle", // "idle" | "loading" | "done" | "failed"
});

/**
 * 개요 창 전용 실시간 텔레메트리. 소스는 REALTIME_MODE 로 고른다.
 *
 * ── ws 모드 (기본) ──
 * 진입하면 (1) 소켓을 열고 (2) 동시에 REST 로 최근 5분을 1회 받아 그래프를 채운다 (백필).
 * WS 백필 메시지는 v0.1 5장에 없으므로 만들지 않는다.
 *
 * REST 는 InfluxDB(4.3), WS 는 PostgreSQL 저장 직후 푸시(3.2)라 가장 최근 몇 초는 REST 에 아직 없을 수 있다.
 * 그래서 "REST 마지막 시각 이후만 WS" 로 자르지 않는다. WS 로 온 샘플은 바로 series 에 쌓고(= 버퍼),
 * REST 응답이 오면 timestamp_utc 를 키로 병합·중복 제거·시각순 정렬한다 (mergeSeries).
 *
 * 재연결(v0.1 5장): 소켓이 끊겼다가 다시 열리면(onopen) 같은 백필을 한 번 더 불러 끊긴 구간을 채운다.
 * mergeSeries 가 순서·중복에 안전하므로 병합 방식은 진입 시 백필과 같다.
 * 첫 연결의 onopen 은 백필하지 않는다(진입 백필이 맡는다). 백필은 한 번에 하나만 돈다:
 * 진행 중에 재연결이 열리면 새로 요청하지 않고, 끝난 뒤 1회만 다시 부른다(끊긴 구간이 그 응답보다 뒤일 수 있다).
 *
 * 백필이 실패해도 실시간은 그대로 돈다. 백필 실패는 stale 이 아니다 (backfill: "failed" 로만 알린다).
 *
 * ── poll 모드 (v0.1 6.1 폴링 대비책) ──
 * POLL_MS 마다 GET /runs/{id}/telemetry?from=now-5분&resolution=raw 를 불러 같은 mergeSeries 로 병합한다.
 * 첫 응답이 백필 역할을 한다. 요청은 한 번에 하나만 돈다(응답이 온 뒤 POLL_MS 후 다음 요청).
 * latest 는 병합된 series 의 마지막 항목이다 (WS 모드에서 마지막으로 받은 메시지와 같은 의미).
 * connected 는 "마지막 폴링이 성공했다" 는 뜻이다.
 * stale 은 응답이 오는 것만으로는 풀리지 않는다. **가장 최신 샘플 시각이 앞으로 나아갔을 때만** 수신으로 본다
 * (Gateway 는 살아 있는데 장비가 멈추면 같은 5분을 계속 돌려주므로).
 *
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

    const recentWindow = () => ({
      from: new Date(Date.now() - WINDOW_SEC * 1000).toISOString(),
      resolution: "raw",
      limit: WINDOW_SEC * 2,
    });

    // ── ws 모드 ───────────────────────────────────────────────
    const startWebSocket = () => {
      // 백필: 최근 WINDOW_SEC 초를 REST 로 받아 병합한다. 진입 시 1회 + 재연결마다 1회.
      let backfillInFlight = false;
      let backfillAgain = false;   // 진행 중에 재연결이 일어났다 → 끝난 뒤 한 번 더
      let everOpened = false;      // 첫 onopen 과 재연결 onopen 을 구분

      const runBackfill = () => {
        if (closed || !runId) return;
        backfillInFlight = true;
        update((v) => ({ ...v, backfill: "loading" }));
        getTelemetry(runId, recentWindow())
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
          })
          .finally(() => {
            backfillInFlight = false;
            if (backfillAgain) {
              backfillAgain = false;
              runBackfill();
            }
          });
      };

      // 재연결 백필: 진행 중이면 중복 요청하지 않고 끝난 뒤로 1회 미룬다
      const backfillAfterReconnect = () => {
        if (backfillInFlight) backfillAgain = true;
        else runBackfill();
      };

      const connect = () => {
        if (closed) return;
        const ws = new WebSocket(authedWsUrl());   // ?token=<JWT> (계약 F)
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
          // 재연결이면 끊긴 동안의 샘플을 REST 로 채운다 (첫 연결은 진입 백필이 맡는다)
          if (everOpened) backfillAfterReconnect();
          everOpened = true;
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

        ws.onclose = (e) => {
          // 정리(cleanup)로 닫힌 이전 소켓의 close 가 늦게 와서 새 소켓의 연결 상태를 덮지 않게
          if (closed) return;
          setConnected(false);
          // 인증 실패로 닫혔으면 /auth/me 로 확인 → 401 이면 client.js 가 세션을 지우고 로그인 화면으로 간다
          if (isAuthClose(e.code)) getMe().catch(() => {});
          // 지수 백오프: 1s → 2s → 4s … 최대 15s
          const delay = Math.min(1000 * 2 ** retryRef.current, 15000);
          retryRef.current += 1;
          setTimeout(connect, delay);
        };

        ws.onerror = () => { /* onclose 가 이어서 처리한다 */ };
      };

      connect();

      // 진입 백필: 소켓과 동시에 요청한다
      runBackfill();

      return () => wsRef.current?.close();   // ← 개요 창을 나가거나 run 이 바뀌면 소켓을 닫는다
    };

    // ── poll 모드 (v0.1 6.1 폴링 대비책) ──────────────────────
    const startPolling = () => {
      if (!runId) return () => {};
      let pollTimer = null;
      let newestMs = -Infinity;    // 지금까지 받은 가장 최신 샘플 시각. 이게 앞으로 가야 "수신" 으로 본다
      let everSucceeded = false;

      const poll = () => {
        if (closed) return;
        getTelemetry(runId, recentWindow())
          .then((res) => {
            if (closed) return;
            const items = res.data?.items ?? [];
            const lastMs = items.length ? Date.parse(items[items.length - 1].timestamp_utc) : NaN;
            if (Number.isFinite(lastMs) && lastMs > newestMs) {
              newestMs = lastMs;
              lastMsgRef.current = Date.now();
              setStale(false);
            }
            everSucceeded = true;
            setConnected(true);
            update((v) => {
              const series = mergeSeries(v.series, items, WINDOW_SEC);
              return { ...v, backfill: "done", series, latest: series[series.length - 1] ?? v.latest };
            });
          })
          .catch(() => {
            if (closed) return;
            setConnected(false);
            // 첫 조회부터 실패하면 백필 실패로 알린다. 이후 실패는 connected=false + (5초 지나면) stale 로 드러난다
            if (!everSucceeded) update((v) => ({ ...v, backfill: "failed" }));
          })
          .finally(() => {
            if (!closed) pollTimer = setTimeout(poll, POLL_MS);
          });
      };

      poll();
      return () => clearTimeout(pollTimer);
    };

    const stopSource = REALTIME_MODE === "poll" ? startPolling() : startWebSocket();

    // 수신이 끊긴 것처럼 보일 때(연결은 살아 있는데 새 데이터가 없을 때) 표시 — 두 모드 공통
    timerRef.current = setInterval(() => {
      if (Date.now() - lastMsgRef.current > STALE_MS) setStale(true);
    }, 1000);

    return () => {
      closed = true;
      clearInterval(timerRef.current);
      stopSource();
      setConnected(false);
    };
  }, [key, deviceId, runId]);

  return {
    latest: view.latest,
    series: view.series,
    backfill: view.backfill,
    connected,
    stale,
    mode: REALTIME_MODE,
    windowSec: WINDOW_SEC,
    cellCount: CELL_COUNT,
  };
}
