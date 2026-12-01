// MSW 브라우저 워커. 개발 모드 + VITE_USE_MOCK=true 일 때만 main.jsx 가 동적 import 한다.
// 핸들러는 API 명세서 v0.1 의 경로·응답 형식을 그대로 따른다.
import { setupWorker } from "msw/browser";
import { configureSimulation } from "../api/mockData";
import { restHandlers } from "./handlers/rest";
import { wsHandlers } from "./handlers/ws";
import { authHandlers } from "./handlers/auth";
import { commandHandlers } from "./handlers/commands";
import { scenario, scenarioName } from "./scenarios";

// 시뮬레이터는 첫 syncToNow() 호출(첫 요청·첫 WS tick) 때 만들어진다. 그 전에 옵션을 정한다.
configureSimulation(scenario.simulation);
console.info(`[mock] scenario: ${scenarioName}  (바꾸려면 ?mock_scenario=<name>)`);

export const worker = setupWorker(...authHandlers, ...commandHandlers, ...restHandlers, ...wsHandlers);
