import { authedWsUrl, isAuthClose } from "./wsUrl";
import { getMe } from "./auth";

// Gateway 실시간 WS(/api/v1/ws) 한 개를 열고, 끊기면 지수 백오프(1s → 최대 15s)로 다시 붙는다.
// - 접속 주소에 ?token=<JWT> 를 붙인다(계약 F). 접속할 때마다 최신 토큰을 읽는다.
// - 인증 실패로 닫히면(1008/4401) GET /auth/me 로 확인한다 → 401 이면 client.js 가 세션을 지우고 로그인 화면으로 간다.
// - 메시지 형식 { type, ts, data }. 구독: { action: "subscribe", topics, filter }.
// 반환값: 정리 함수(소켓을 닫고 재연결을 멈춘다).
export function connectLive({ topics, filter = {}, onMessage, onOpen, onClose }) {
  let ws = null;
  let retry = 0;
  let closed = false;
  let timer = null;
  let everOpened = false;

  const connect = () => {
    if (closed) return;
    ws = new WebSocket(authedWsUrl());
    ws.onopen = () => {
      retry = 0;
      ws.send(JSON.stringify({ action: "subscribe", topics, filter }));
      onOpen?.({ reconnected: everOpened });
      everOpened = true;
    };
    ws.onmessage = (e) => {
      if (closed) return;
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      onMessage?.(msg);
    };
    ws.onclose = (e) => {
      if (closed) return;
      onClose?.(e);
      if (isAuthClose(e.code)) getMe().catch(() => { /* 401 이면 client.js 가 세션을 지운다 */ });
      const delay = Math.min(1000 * 2 ** retry, 15000);
      retry += 1;
      timer = setTimeout(connect, delay);
    };
    ws.onerror = () => { /* onclose 가 이어서 처리한다 */ };
  };

  connect();
  return () => {
    closed = true;
    clearTimeout(timer);
    ws?.close();
  };
}
