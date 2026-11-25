import api from "./client";

// 장비 제어 명령 — Gateway POST /devices/{id}/commands (MQTT cellguard/v1/{id}/command 로 전달, 엣지가 실행).
// 하드웨어를 움직이는 명령이라 PIN(X-Command-Pin)이 필요하다. PIN 은 번들에 넣지 않고 사용자가 입력한다.
// 로그인 세션(401 이면 로그아웃)과 섞이지 않게 skipSessionClear 를 붙인다 — PIN 이 틀려도 로그아웃되지 않는다.

/** body 예: { command: "mode", mode: "hold", target_mv: 700 } / { command: "inject", kind: "leak", cell: 2, ai_cutoff: true } */
export function sendCommand(deviceId, body, pin) {
  return api.post(`/devices/${encodeURIComponent(deviceId)}/commands`, body, {
    headers: { "X-Command-Pin": pin },
    skipSessionClear: true,
  });
}

/** 엣지가 처리하고 올린 COMMAND_ACK 최근 5건 (최근 30분) */
export function getCommandResults(deviceId) {
  return api.get(`/devices/${encodeURIComponent(deviceId)}/commands/last`);
}
