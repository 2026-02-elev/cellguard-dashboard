// MSW 목업 시나리오 스위치.
//
// 켜는 방법 (우선순위 순)
//   1. URL 쿼리:  http://localhost:5173/?mock_scenario=stop-after-10s
//   2. .env.development.local 등:  VITE_MOCK_SCENARIO=drop-connection
//   3. 기본값:    normal
// 시나리오는 페이지 로드 때 한 번 정해진다. 바꾸려면 URL 을 바꾸고 새로고침한다.

export const SCENARIOS = {
  /** 1초마다 텔레메트리. 과거 데이터에 셀 3 HEAT 주입 구간(40 °C 초과) 포함 */
  normal: { simulation: {} },

  /** 구독 후 10개만 보내고 소켓은 연 채로 침묵 → "데이터 수신 중단" 배너 */
  "stop-after-10s": { simulation: {}, ws: { stopAfterMessages: 10 } },

  /** 5초 보낸 뒤 서버가 끊고, 20초 동안 재접속을 거부 → 재연결 지수 백오프 */
  "drop-connection": { simulation: {}, ws: { dropAfterMessages: 5, outageMs: 20000 } },

  /** 셀 3 ESR 열화: 온도가 계속 올라 40 °C(경고) → 45 °C(이상) → 50 °C 에서 TRIPPED */
  "cell3-degrading": { simulation: { cell3Degrading: true } },

  /** GET /runs/{id}/telemetry 를 3초 늦게 응답 → 개요 창 백필보다 WS 가 먼저 흐르는 상황 (?__delay=3000 과 같은 효과) */
  "slow-backfill": { simulation: {}, rest: { telemetryDelayMs: 3000 } },

  /** GET /runs/{id}/telemetry 가 항상 500 → 백필 실패해도 실시간은 도는지 (__mock/error 와 같은 응답) */
  "backfill-error": { simulation: {}, rest: { telemetryError: true } },
};

function resolveScenarioName() {
  const fromUrl = new URLSearchParams(globalThis.location?.search ?? "").get("mock_scenario");
  const name = fromUrl || import.meta.env.VITE_MOCK_SCENARIO || "normal";
  if (!SCENARIOS[name]) {
    console.warn(`[mock] 알 수 없는 시나리오 "${name}" → normal 로 대체. 가능: ${Object.keys(SCENARIOS).join(", ")}`);
    return "normal";
  }
  return name;
}

export const scenarioName = resolveScenarioName();
export const scenario = SCENARIOS[scenarioName];
