import { useCallback, useEffect, useRef, useState } from "react";
import { wsUrl } from "../api/wsUrl";
import { TIMELINE_EVENT_TYPES, getAiEvents } from "../api/ai";
import { classifyEvent } from "./aiEvents";
import { REALTIME_MODE } from "./useRealtimeTelemetry";

// 엣지 AI 고장 탐지·차단을 화면 어디에 있든 바로 알린다.
// - ws 모드: Gateway WS 의 events 토픽(type "event")을 구독한다. 개요 창 텔레메트리 소켓과 따로 연다.
// - poll 모드(VITE_WS_MODE=poll): 3초마다 GET /events 로 새 이벤트를 받는다.
// - 들어올 때·재연결 때는 REST 로 최근 이벤트를 채운다(그건 토스트 없이 목록에만).
// 토스트는 warning(탐지)·critical(차단)만 띄운다. 밸런싱 방전 신호·고장 주입·차단 해제(info)는 목록에만 남긴다.
// flash: 화면 가운데 크게 띄울 알림 하나. 차단(critical)이 떠 있는 동안 뒤따라온 탐지(warning)로 바꾸지 않는다.

const MAX_ALERTS = 100;
const POLL_MS = 3000;
const CATCHUP_MIN = 30;           // 들어올 때 최근 30분을 목록에 채운다
const TOAST_MAX_AGE_MS = 120000;  // 재연결로 늦게 받은 이벤트는 2분 안의 것만 토스트
const FLASH_HOLD_MS = 8000;       // 차단 알림이 떠 있는 동안은 탐지 알림으로 덮지 않는다

export function useFaultAlerts(deviceId) {
  const [alerts, setAlerts] = useState([]);   // 최신이 앞
  const [toasts, setToasts] = useState([]);
  const [unread, setUnread] = useState(0);
  const [flash, setFlash] = useState(null);   // { alert, shownAt }
  const seen = useRef(new Set());
  const newestAt = useRef(null);

  const ingest = useCallback((payloads, { toast }) => {
    const fresh = [];
    for (const p of payloads) {
      const a = classifyEvent(p);
      if (!a || !a.id || seen.current.has(a.id)) continue;
      seen.current.add(a.id);
      fresh.push(a);
      if (!newestAt.current || a.at > newestAt.current) newestAt.current = a.at;
    }
    if (!fresh.length) return;
    fresh.sort((x, y) => (x.at < y.at ? 1 : -1));
    setAlerts((prev) => [...fresh, ...prev].sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, MAX_ALERTS));
    if (!toast) return;
    const now = Date.now();
    const loud = fresh.filter((a) => a.level !== "info" && now - Date.parse(a.at) < TOAST_MAX_AGE_MS);
    if (!loud.length) return;
    setToasts((prev) => [...loud, ...prev].slice(0, 5));
    setUnread((n) => n + loud.length);
    const top = loud.find((a) => a.level === "critical") ?? loud[0];
    setFlash((prev) => (prev && prev.alert.level === "critical" && top.level !== "critical" && now - prev.shownAt < FLASH_HOLD_MS
      ? prev : { alert: top, shownAt: now }));
    if (loud.some((a) => a.level === "critical")) beep();
  }, []);

  const fetchSince = useCallback((from, toast) => {
    if (!deviceId) return Promise.resolve();
    return getAiEvents(deviceId, { from, limit: 100, event_type: TIMELINE_EVENT_TYPES })
      .then((res) => ingest((res.data?.items ?? []).map((it) => it.payload ?? it), { toast }))
      .catch(() => { /* 목록은 다음 기회에 채운다 */ });
  }, [deviceId, ingest]);

  useEffect(() => {
    if (!deviceId) return undefined;
    let closed = false;
    seen.current = new Set();
    newestAt.current = null;
    // 장비가 바뀌면 이전 장비의 알림은 정리(cleanup)에서 비운다
    const reset = () => { setAlerts([]); setToasts([]); setUnread(0); setFlash(null); };
    const sinceStart = new Date(Date.now() - CATCHUP_MIN * 60000).toISOString();
    fetchSince(sinceStart, false);

    if (REALTIME_MODE === "poll") {
      let timer = null;
      const poll = () => {
        if (closed) return;
        fetchSince(newestAt.current ?? sinceStart, true).finally(() => {
          if (!closed) timer = setTimeout(poll, POLL_MS);
        });
      };
      timer = setTimeout(poll, POLL_MS);
      return () => { closed = true; clearTimeout(timer); reset(); };
    }

    let ws = null;
    let retry = 0;
    let everOpened = false;
    const connect = () => {
      if (closed) return;
      ws = new WebSocket(wsUrl());
      ws.onopen = () => {
        retry = 0;
        ws.send(JSON.stringify({ action: "subscribe", topics: ["events"], filter: { device_id: deviceId } }));
        if (everOpened) fetchSince(newestAt.current ?? sinceStart, true);   // 끊긴 동안 놓친 것
        everOpened = true;
      };
      ws.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.type === "event") ingest([msg.data], { toast: true });
      };
      ws.onclose = () => {
        if (closed) return;
        const delay = Math.min(1000 * 2 ** retry, 15000);
        retry += 1;
        setTimeout(connect, delay);
      };
      ws.onerror = () => { /* onclose 가 처리 */ };
    };
    connect();
    return () => { closed = true; ws?.close(); reset(); };
  }, [deviceId, fetchSince, ingest]);

  const dismiss = useCallback((id) => setToasts((prev) => prev.filter((t) => t.id !== id)), []);
  const markRead = useCallback(() => setUnread(0), []);
  const closeFlash = useCallback(() => setFlash(null), []);

  return { alerts, toasts, unread, dismiss, markRead, flash: flash?.alert ?? null, closeFlash };
}

// 차단 알림음 (짧은 두 번 삐). 사용자가 페이지를 한 번도 누르지 않았으면 브라우저가 막는다 — 그래도 토스트는 뜬다
function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.25].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.2);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.2);
    });
    setTimeout(() => ctx.close(), 800);
  } catch { /* 소리는 없어도 된다 */ }
}
