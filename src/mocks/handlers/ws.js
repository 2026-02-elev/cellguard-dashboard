// WebSocket 목업 — API 명세서 v0.1 5장. 프로토콜은 원시 WebSocket + JSON 텍스트 프레임.
// 주소는 앱과 같은 wsUrl() (= VITE_WS_URL, ws://localhost:3000/api/v1/ws) 를 정확히 쓴다.
// 와일드카드 금지 — Vite HMR 소켓까지 잡힌다.
//
// [v0.1 미정의 — 팀 확인 필요] 이 파일에서 임시로 정한 것 (README 목록과 같이 관리)
//   - 알 수 없는 topic 의 오류 코드: v0.1 예시의 INVALID_ACTION 을 그대로 쓴다.
//   - 구독 응답(ack)은 보내지 않는다. v0.1 에 구독 확인 메시지가 없다.
//   - 목업 시나리오의 종료 코드(1011 drop, 1013 outage)는 목업 전용이다. 실제 Gateway 의 코드는 정해진 바 없다.
import { ws } from "msw/ws";
import { wsUrl } from "../../api/wsUrl";
import { DEVICE_ID, RUN_ID, mockEvents, syncToNow } from "../../api/mockData";
import { scenario } from "../scenarios";
import { currentPrediction } from "../serverMock";

const TOPICS = ["telemetry", "events", "ai", "device_status"];
const wsOptions = scenario.ws ?? {};
let outageUntil = 0;   // drop-connection: 이 시각까지 새 연결을 거부

const telemetryLink = ws.link(wsUrl());

const frame = (type, data) => JSON.stringify({ type, ts: new Date().toISOString(), ...(data !== undefined ? { data } : {}) });
const errorFrame = (code, message) => JSON.stringify({ type: "error", code, message });

export const wsHandlers = [
  telemetryLink.addEventListener("connection", ({ client }) => {
    // drop-connection 의 장애 구간: 연결되자마자 닫는다 (서버 거부 흉내)
    if (Date.now() < outageUntil) {
      client.close(1013, "mock outage");   // 1013 Try Again Later
      return;
    }

    const topics = new Set();
    let filter = {};
    let sent = 0;
    let eventCursor = mockEvents.length;
    let lastPredId = null;
    let statusTick = 0;

    const matches = () =>
      (!filter.device_id || filter.device_id === DEVICE_ID) &&
      (!filter.run_id || filter.run_id === RUN_ID);

    const tick = () => {
      if (!topics.size || !matches()) return;
      if (wsOptions.stopAfterMessages != null && sent >= wsOptions.stopAfterMessages) return;   // 소켓은 열린 채 침묵

      const samples = syncToNow();
      if (topics.has("telemetry")) {
        client.send(frame("telemetry", samples[samples.length - 1]));   // 2.1 형태 그대로
        sent += 1;
      }
      if (topics.has("events")) {
        for (; eventCursor < mockEvents.length; eventCursor++) client.send(frame("event", mockEvents[eventCursor]));
      }
      eventCursor = mockEvents.length;
      if (topics.has("ai")) {   // 분이 바뀔 때마다 엣지 AI 판정 1건 (ai_prediction_v1 그대로)
        const p = currentPrediction();
        if (p.prediction_id !== lastPredId) {
          if (lastPredId) client.send(frame("ai_prediction", p));
          lastPredId = p.prediction_id;
        }
      }
      if (topics.has("device_status") && statusTick++ % 15 === 0) {   // 15초마다 연결 상태
        const s = samples[samples.length - 1];
        client.send(frame("device_status", { device_id: DEVICE_ID, online: true, last_seen_at: s?.timestamp_utc ?? new Date().toISOString() }));
      }

      if (wsOptions.dropAfterMessages != null && sent >= wsOptions.dropAfterMessages) {
        outageUntil = Date.now() + (wsOptions.outageMs ?? 0);
        stop();
        client.close(1011, "mock drop");   // 1011 Internal Error — 서버 쪽 비정상 종료 흉내
      }
    };

    const timer = setInterval(tick, 1000);
    const stop = () => clearInterval(timer);
    client.addEventListener("close", stop);

    client.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        client.send(errorFrame("INVALID_ACTION", "JSON 텍스트 프레임이 아닙니다."));
        return;
      }
      switch (msg?.action) {
        case "subscribe": {
          const unknown = (msg.topics ?? []).filter((t) => !TOPICS.includes(t));
          if (unknown.length) {   // [v0.1 미정의 — 팀 확인 필요] 오류 코드 INVALID_ACTION 임시 사용
            client.send(errorFrame("INVALID_ACTION", `알 수 없는 topic: ${unknown.join(", ")}`));
            return;
          }
          msg.topics.forEach((t) => topics.add(t));
          filter = msg.filter ?? {};
          break;
        }
        case "unsubscribe":
          (msg.topics ?? []).forEach((t) => topics.delete(t));
          break;
        case "ping":
          client.send(frame("pong"));
          break;
        default:
          client.send(errorFrame("INVALID_ACTION", `알 수 없는 action: ${msg?.action}`));
      }
    });
  }),
];
