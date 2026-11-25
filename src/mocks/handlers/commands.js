// 제어 명령 목업 — 전부 목업(VITE_USE_MOCK=true) 모드에서만 쓴다. 실제 Gateway 는 POST /devices/{id}/commands 로 MQTT 에 보낸다.
// PIN 은 "0000" 이 맞는 값이다.
import { http, HttpResponse } from "msw/http";

const API = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000/api/v1").replace(/\/$/, "");
const acks = [];

export const commandHandlers = [
  http.post(`${API}/devices/:deviceId/commands`, async ({ request, params }) => {
    if (request.headers.get("X-Command-Pin") !== "0000") {
      return HttpResponse.json({ error: { code: "UNAUTHORIZED", message: "PIN 이 올바르지 않습니다." } }, { status: 401 });
    }
    const body = await request.json();
    acks.unshift({ received_at: new Date().toISOString(), ok: true, command: body, message: `목업: ${body.command} 처리` });
    acks.length = Math.min(acks.length, 5);
    return HttpResponse.json({ accepted: true, device_id: params.deviceId, command: body }, { status: 202 });
  }),

  http.get(`${API}/devices/:deviceId/commands/last`, ({ params }) =>
    HttpResponse.json({ device_id: params.deviceId, items: acks })),
];
