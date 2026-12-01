# CellGuard Dashboard

## 현재 상태 요약 (팀 공유용, 2026-11-25 기준)

대시보드는 **API 명세서 v0.1(확정)** 을 그대로 흉내 내는 MSW 목업 위에서 개발해 왔고, 2026-11-25 부터
**실제 API Gateway(`develop`)에도 붙는다** — REST 와 WebSocket(`/api/v1/ws`, Gateway PR #10) 모두.
**로그인은 미구현으로 팀 결정(2026-11-25)** — Gateway 에 붙을 때는 로그인 화면을 **개발용 우회**로 건너뛴다 → 아래 "실행 모드".
WS 가 안 될 때를 위한 **REST 폴링 폴백**(v0.1 6.1)도 남겨 두었다.
화면 코드는 진짜 API 만 부르고, 목업은 브라우저 안에서 그 요청을 가로챈다.
Gateway 쪽에 요청할 명세 위반·미구현 목록은 [`docs/gateway-requests.md`](docs/gateway-requests.md).

### 실행 모드 (`.env`)

값 4개의 조합으로 모드를 고른다. `.env.development`(커밋됨)는 **목업** 모드로 두고,
다른 모드는 `.env.development.local`(커밋 안 됨, `*.local`)에 바꿀 값만 적어 덮어쓴다. 값을 바꾸면 Vite 가 개발 서버를 자동으로 다시 시작한다.

| 모드 | `VITE_USE_MOCK` | `VITE_WS_MODE` | `VITE_AUTH_MODE` | 언제 |
|---|---|---|---|---|
| **목업** (지금까지, 기본값) | `true` | `ws` | `on` | Gateway 없이 화면 개발 |
| **Gateway 연결** | `false` | `ws` | `off` | Gateway(`develop`, PR #10 이후)에 붙을 때. 로그인은 미구현으로 결정이라 `off` 고정 |
| ↳ 폴백: WS 장애 시 | `false` | `poll` | `off` | Gateway WS 가 안 될 때만 (v0.1 6.1 폴링 대비책). 아래 "폴링 폴백" |
| **발표 백업** | `true` | `ws` | `on` | 발표 때 Gateway·네트워크가 안 될 때. 목업 시나리오(`?mock_scenario=cell3-degrading-fast` 등)로 시연 |

공통: `VITE_API_BASE_URL=/api/v1` — Vite 프록시(`vite.config.js`: `/api` → `http://localhost:3000`)를 거쳐
같은 origin 으로 보낸다(**CORS 우회.** Gateway 에 CORS 설정이 없다). 목업도 이 상대 경로를 그대로 가로챈다.
WS 주소는 `VITE_WS_URL=ws://localhost:3000/api/v1/ws` 로 직접 붙는다(WebSocket 은 CORS 대상이 아님).

Gateway 연결 예 (`.env.development.local`):

```
VITE_USE_MOCK=false
VITE_WS_MODE=ws
VITE_AUTH_MODE=off
```

WS 가 안 되면 `VITE_WS_MODE=poll` 한 줄만 바꾼다.

Gateway 를 로컬에서 띄우는 법(`develop` 브랜치): `.env.example` → `.env` 복사 후 값 채우기 → `docker compose up -d`
(PostgreSQL 5433 · InfluxDB 8086 · Mosquitto 1883) → `npm ci` → `node server.js`(포트 3000) →
데이터는 `DEVICE_ID=cellguard-001 PACK_ID=pack-01 RUN_ID=run-20261118-001 node scripts/mockHardware_v2.js`
(대시보드의 고정 `deviceId`·`runId` 와 맞춘다). `.env` 가 없으면 Gateway 가 바로 죽는다.

#### 폴링 폴백 — `VITE_WS_MODE=poll` (v0.1 6.1 "폴링 대비책")

**지금은 기본 경로가 아니라 폴백이다.** Gateway 에 WS 가 생겨(PR #10) "Gateway 연결" 모드는 `ws` 를 쓴다.
폴링 코드는 지우지 않는다 — Gateway WS 가 죽었거나, 네트워크·프록시가 WebSocket 을 막는 환경에서 `VITE_WS_MODE=poll` 로 바꿔 쓴다.
(처음에는 Gateway 에 WS 가 없어서 만들었다. WS 가 없으면 개요 창은 아무것도 받지 못한다.)

- **2초마다** `GET /runs/{id}/telemetry?from=<now-5분>&resolution=raw&limit=600` 을 부른다. 1초는 과하다(1Hz 데이터를 매초 5분치씩 다시 받게 된다).
  요청은 한 번에 하나만 돈다(응답이 온 뒤 2초 후 다음 요청).
- 응답은 WS 모드와 **같은 `mergeSeries`** 로 그래프에 병합한다. 첫 응답이 백필 역할을 한다.
- 셀 카드 4개의 최신값은 병합된 그래프 데이터의 **마지막 항목**이다.
- **수신 중단(stale, 5초)도 동작한다.** 응답이 오는 것만으로는 수신으로 보지 않고, **가장 최신 샘플 시각이 앞으로 나아갔을 때만** 수신으로 본다
  (Gateway 는 살아 있는데 장비가 멈추면 같은 5분을 계속 돌려주므로). 실측: 장비를 멈추면 약 7초 뒤(5초 + 폴링 간격) 배너, 다시 켜면 2초 안에 해제.
- 배지는 "실시간 연결됨" 대신 **"REST 폴링 (2초)"**, 폴링이 실패하면 "연결 끊김".
- WS 가 복구되면 `VITE_WS_MODE=ws` 로 되돌린다. 두 모드는 같은 훅·같은 `mergeSeries` 를 쓰므로 화면 코드는 그대로다.

#### 로그인 우회 — `VITE_AUTH_MODE=off` (개발 전용)

**로그인은 미구현으로 팀 결정**(2026-11-25, v0.1 8장 #2 "1차 미적용"). Gateway 에 `/auth/*` 가 없으므로 Gateway 에 붙을 때는 로그인 화면을 건너뛴다.
로그인 관련 코드(`LoginPage.jsx`, `src/auth/*`, `src/api/auth.js`, 목업 `src/mocks/handlers/auth.js`)는 지우지 않고 남겨 두었다 — 목업·발표 백업 모드(`on`)에서는 목업 로그인으로 그대로 보인다.

- 토큰이 없어도 대시보드를 바로 보여 준다. `/auth/me` 를 부르지 않는다.
- 계정명 자리에 **"개발 모드 (인증 꺼짐)"** 표시, 로그아웃 버튼은 숨긴다.
- **개발 서버에서만 동작한다.** `App.jsx` 의 조건이 `import.meta.env.DEV && VITE_AUTH_MODE === "off"` 라서 프로덕션 빌드에서는 값과 무관하게 항상 꺼진다.
- **인증을 도입하기로 하면** `VITE_AUTH_MODE=on` 으로 되돌린다. 지금은 계획이 없다.

### 화면

| 화면 | 하는 일 |
|---|---|
| **로그인** (미구현 결정 — 목업 전용) | **로그인은 미구현으로 팀 결정(2026-11-25).** 목업·발표 백업 모드(`VITE_AUTH_MODE=on`)에서만 목업 로그인으로 보인다. 관리자 로그인. 토큰이 없으면 이 화면만 보이고, 개요·셀 상태는 렌더되지 않는다(소켓·폴링도 시작 안 함). 로그아웃·만료(`expires_at`)·토큰 삭제·API 401 이면 이 화면으로 돌아온다. `VITE_AUTH_MODE=off`(개발 전용)면 건너뛴다. |
| **개요** | 진입 시 REST(`/runs/{id}/telemetry`)로 최근 5분을 채우고(백필), 이후 WebSocket(`/api/v1/ws`)으로 1초마다 이어 붙여 셀 4개의 전압·온도·품질 카드와 실시간 전압 그래프(x축 `-5분 … 지금`)를 그린다. 수신이 5초 끊기면 "데이터 수신 중단" 배너, 소켓이 끊기면 지수 백오프로 재연결하고 재연결 시 백필을 다시 불러 끊긴 구간을 채운다. `VITE_WS_MODE=poll` 이면 WS 대신 2초마다 REST 로 같은 5분을 받아 병합한다. |
| **셀 상태** | REST 로 run 요약(`/runs/{id}/summary`)·run 상세(`/runs/{id}`)·최근 시계열을 10초마다 받아 요약 카드 4개, 셀별 상태 배지를 그린다. 전압 추이 그래프는 기간별로 따로 받는다(10m=`1s`, 1h=`10s`, 6h=`1m`, 24h=`5m`, x축은 KST 시각). "현재 실험 / 장비 전체" 토글: 장비 전체는 run 을 넘어서 `GET /telemetry/aggregate?device_id=` 로 받는다. |
| **이벤트** | 왼쪽: 지금 run 의 이벤트·AI 판정 타임라인(`/runs/{id}/timeline`, 최신이 위, TRIPPED 빨간 강조, AI 판정 숨기기). 오른쪽: 장비 전체 고장 주입 이력(`/events?device_id=`) — 같은 고장·셀의 REQUESTED→COMMANDED→APPLIED→OBSERVABLE→RELEASED 를 한 줄로 묶어 단계 칩으로 보여 준다(`src/hooks/faultEvents.js`). 10초마다 갱신. |
| **AI 판정** | 엣지(Pi) AI 의 탐지·차단 이력. `GET /events?event_type=OBSERVABLE,TRIPPED&include_payload=true` 로 받아, `OBSERVABLE`(`details.source=edge_ai`)은 AI 탐지, `TRIPPED`(`details.cause=AI_CUTOFF`)는 AI 판정 배터리 차단, 나머지 `TRIPPED` 는 펌웨어 보호 차단으로 나눈다. 24시간 KPI, 최근 AI 차단(모델·주입 고장·탐지 지연), 이력 표(밸런싱 방전 신호는 기본으로 숨김). |
| **열화·수명** | 서버 AI(MLOps ④⑤) 결과. 셀별 잔여 수명 카드(`/devices/{id}/rul` — 남은 사이클, 95% 구간, SOH, 가장 짧은 셀 강조, 추정값 안내 문구)와 열화 추세 차트(`/devices/{id}/degradation` — SOH·정전용량·ESR·ESR 변화율 선택, 셀별 최신값 표). 1분마다 갱신. MLOps 가 결과를 올리기 전에는 "아직 결과가 없습니다". |
| **모델·OTA** | 엣지에 설치된 모델 버전(진단 `SERVICE_START`·`OTA_CHECK`·`OTA_RESULT` 의 `versions`), 엣지가 보고한 OTA 적용 이력(`OTA_RESULT`), 서버 레지스트리(`/models`)·OTA 배포 결과(`/devices/{id}/ota/deployments`). 뒤의 둘은 MLOps → Gateway 연동 뒤 채워진다. |
| **연결 상태 배지** (상단 바) | `/devices/{id}/health` — 온라인/오프라인·마지막 수신 경과, 마지막 자가진단 결과. 10초마다 갱신. |
| **실시간 알림** (모든 탭) | `useFaultAlerts` 가 WS `events` 토픽을 따로 구독한다. AI 탐지는 노란 토스트(15초 뒤 닫힘), AI 차단·펌웨어 차단은 빨간 토스트(누를 때까지)와 알림음. 탭의 "AI 판정" 옆에 읽지 않은 수. 재연결 때는 REST 로 놓친 이벤트를 채운다. `VITE_WS_MODE=poll` 이면 3초 REST 폴링. |

### 파일 역할

| 파일 | 역할 |
|---|---|
| `src/main.jsx` | `VITE_USE_MOCK` 이 `true`(전부 목업) 또는 `auth`(로그인만 목업)일 때만 MSW 워커를 켠 뒤 렌더한다 |
| `src/hooks/useActiveRun.js` | 화면이 볼 장비·run 을 서버에서 고른다 (고정 ID 없음) |
| `src/App.jsx` | 세션이 없으면 로그인 화면, 있으면 탭 전환(개요 / 셀 상태 / AI 판정 / 모델·OTA / 제어) + 실시간 알림 + 계정명·로그아웃. `VITE_AUTH_MODE=off`(개발 전용)면 로그인 우회. `deviceId`·`runId` 는 `useActiveRun` 이 서버에서 고른다 |
| `src/pages/LoginPage.jsx` · `OverviewPage.jsx` · `CellDetailPage.jsx` | 세 화면 |
| `src/pages/AiPage.jsx` · `ModelsPage.jsx` · `src/api/ai.js` | AI 판정 · 모델·OTA 화면과 그 REST 경로 |
| `src/hooks/useFaultAlerts.js` · `aiEvents.js` · `src/components/AlertToaster.jsx` | 실시간 AI 탐지·차단 알림 (WS `events` 구독, 이벤트 분류·문구, 토스트) |
| `src/components/LiveStatus.jsx` · `FaultFlash.jsx` | 개요 맨 위 큰 상태 배너(차단 / 고장 발생 / 충전 / 방전 / 밸런싱 / 정상, 시연 모드면 단계 표시)와 화면 가운데 큰 고장 알림. 개요 "최근 이벤트"는 고장 주입(COMMANDED)·차단 해제(RESET)까지 보여 준다 |
| `src/auth/session.js` · `useSession.js` | 토큰 저장소(메모리 + `localStorage.cg_token` / `cg_token_expires_at`). 1초마다 만료·삭제 확인 |
| `src/components/TimeSeriesChart.jsx` · `chartScale.js` | 두 화면 공용 시계열 차트. x축(상대/KST 절대)·y축 눈금·결측 구간 끊기는 `chartScale.js` 한 곳에 있다 |
| `src/hooks/useRealtimeTelemetry.js` | 개요 창 WS 구독·재연결·수신 중단 판정, 진입 시 REST 백필. `VITE_WS_MODE=poll` 이면 2초 REST 폴링 |
| `src/hooks/mergeSeries.js` | 백필(REST)과 실시간(WS)을 `timestamp_utc` 키로 병합·중복 제거·시각순 정렬·5분 초과분 제거 |
| `src/hooks/useCellData.js` | 셀 상태 창 REST 폴링, 명세 2.1 배열 → 셀 객체 변환(`normalizeCells`), 최신 샘플로 TRIPPED 확인 |
| `src/hooks/cellStatus.js` | 셀 상태 판정(`judgeCells`: 절대 + 셀 간 상대, 이유 문장 포함), TRIPPED 판단(`tripInfo`). 두 화면 공용 |
| `src/api/client.js` · `cells.js` · `auth.js` · `wsUrl.js` | axios 클라이언트(6장 오류 형식 처리, 토큰 첨부, 401 이면 세션 삭제), v0.1 REST 경로 함수(`telemetry/latest` 의 `{item}` 래핑은 `unwrapLatest` 가 푼다), 인증 경로(제안), WS 주소 |
| `src/api/mockData.js` | 목업 데이터. v0.1 필드 이름 그대로인 **상태 있는 시뮬레이터**(24시간 과거 + 실시간 1초씩) |
| `src/mocks/handlers/rest.js` · `ws.js` · `auth.js` | v0.1 4장·5장 핸들러 + 인증 제안 경로. 집계·필터·오류 응답을 실제 서버처럼 계산 |
| `src/mocks/scenarios.js` · `browser.js` | 목업 시나리오 스위치, 워커 구성 |
| `public/mockServiceWorker.js` | `msw init` 생성 파일. `VITE_USE_MOCK` 이 `true`·`auth` 가 아닌 빌드에서는 `vite.config.js` 플러그인이 제거 |

### Gateway 연동 체크리스트

1~3 은 2026-11-25 에 처리했다(위 "실행 모드"). 남은 것은 4 이후.

1. ~~`VITE_USE_MOCK=false`~~ → 모드 조합으로 정리 (`.env.development.local`).
2. ~~주소~~ → `VITE_API_BASE_URL=/api/v1` + Vite 프록시. Gateway 가 `localhost:3000` 이 아니면 `vite.config.js` 의 proxy `target` 과 `VITE_WS_URL` 을 바꾼다.
3. ~~CORS~~ → Vite 프록시로 같은 origin. Gateway 에는 CORS 설정이 없다(실측). 나중에 WS 도 프록시로 넘기려면 proxy 에 `ws: true` 가 필요하다.
4. ~~프로덕션 경로 불일치~~ → **처리함 (서버 배포본).** Dockerfile 은 `VITE_API_BASE_URL=/api/v1`, `VITE_WS_URL=` (비움 → `wsUrl()` 이 접속한
   페이지의 호스트로 `wss://<host>/api/v1/ws` 를 만든다), `VITE_USE_MOCK=auth` 로 빌드한다. `nginx.conf` 의 `/api/v1/` 규칙은 경로를 떼지 않고
   그대로 Gateway 로 넘기며 WebSocket 업그레이드도 통과시킨다(`/api/health` 같은 기존 `/api/` 규칙은 그대로).
   - **`VITE_USE_MOCK=auth`**: 로그인(`/auth/*`)만 MSW 목업이고 나머지 REST·WS 는 실제 Gateway 로 간다. 서버 배포본의 로그인 화면은 목업 로그인이다
     (`AUTH_OFF` 우회는 개발 서버 전용이라 서버에서는 쓸 수 없다). 인증은 미구현 결정이므로 이 로그인은 화면용일 뿐 데이터 API 를 막지 않는다.
5. ~~인증~~ → **로그인은 미구현으로 팀 결정(2026-11-25).** 대시보드에는 목업/개발용 구현만 남아 있다(위 "로그인 우회").
   남은 것은 WS 인증·인증 실패 close code·구독 ack 결정뿐이다 → `docs/gateway-requests.md` #2.
   참고: 목업 로그인(`src/mocks/handlers/auth.js`)은 `VITE_MOCK_ADMIN_ID` / `VITE_MOCK_ADMIN_PW` 와 평문 비교하는 목업 전용이고, 토큰은 서명 없는 가짜다.
   인증을 도입하게 되면 비밀번호 해시·JWT 서명 키는 Gateway 비밀 설정에만 두고, 프론트(`VITE_*`)에는 절대 두지 않는다.
6. ~~장비·run 선택~~ → `src/hooks/useActiveRun.js` 가 `GET /devices`(온라인 우선, 마지막 수신 최신) → `GET /devices/{id}/runs`(마지막 샘플 최신)로
   자동으로 고르고 30초마다 갱신한다. 장비·run 을 사람이 고르는 UI 는 아직 없다.
7. **아래 "팀 확인 필요" 표의 값이 확정되면** 그에 맞춰 핸들러와 화면(특히 `cellStatus.js` 의 임계값·trip 문구)을 고친다.

### 남은 미구현

- **화면:** 장비 선택 드롭다운. (연결 상태 배지·이벤트 타임라인·고장 주입 이력·열화 추세·잔여 수명·장기 추세는 연결됨)
- **개요 창의 run 자동 선택:** 지금은 `App.jsx` 의 고정 `runId`. `GET /devices/{id}/runs?status=OPEN` 으로 찾는 방식은 팀 확인 후 구현(아래 #14).
- **목업 핸들러:** 화면에서 아직 쓰지 않아 만들지 않았다. 화면이 필요해지면 v0.1 형식대로 추가한다.
  - 4.5 자가진단·진단 로그 전체 (`/health-reports`, `/diagnostics`)
  - 4.6 AI 분석 결과 중 `/ai-results`, `/anomalies` (`/degradation`·`/rul`·4.3 `/telemetry/aggregate` 는 실제 Gateway 형태로 추가함)
  - 4.7 모델 레지스트리·OTA 전체, `/packs/{id}/calibration`
  - 4.8 내보내기 (`/exports/*`), `/artifacts`
  - WS 서버 → 클라이언트 중 `ai_prediction`, `ai_result`, `device_status`, `ota_status` (`telemetry`, `event`, `pong`, `error` 만 구현)
---

## 팀 확인 필요 (v0.1 미정의)

명세서 v0.1 은 확정이다. 아래 값은 **v0.1 에 정의가 없어서 대시보드 목업에서 임시로 정했다.**
Gateway 담당자에게 핸들러를 넘길 때 이 표를 같이 주고 확인받는다.
코드에는 모두 `[v0.1 미정의 — 팀 확인 필요]` 주석이 붙어 있다(`grep -rn "v0.1 미정의" src`).

| # | 항목 | 임시로 정한 값 | 파일 | v0.1 에서 비어 있는 곳 | 제안값 |
|---|---|---|---|---|---|
| 1 | `temperature_quality` enum | `VALID` / `MISSING` 만 사용. summary 의 `temperature_saturated_samples` 는 `SATURATED` 를 가정해 셈(목업은 항상 0) | `src/api/mockData.js`, `src/mocks/handlers/rest.js` | 2.1 이 `array<enum>(4)` 라고만 하고 값 목록이 없다 (전압·전류 품질은 목록이 있음) | `VALID` / `MISSING` / `SATURATED` / `OUT_OF_RANGE`. `SATURATED` 는 4.2 `data_quality.temperature_saturated_samples` 가 이미 전제하고 있다 |
| 2 | `controller_state` 값, `trip_reason` 정상값 | 목업 `DISCHARGING` / `CHARGING` / `TRIPPED`, 정상 시 `trip_reason: null`. **실제 Gateway(mockHardware_v2) 는 `NORMAL`, 정상 시 `trip_reason: "NONE"`.** `tripInfo` 는 `null`·`""`·`"NONE"` 을 정상으로, `controller_state` 가 `NORMAL`/`CHARGING`/`DISCHARGING` 이면 트립 아님으로 본다 | `src/api/mockData.js`, `src/hooks/cellStatus.js` 의 `NO_TRIP_REASONS`·`NORMAL_CONTROLLER_STATES` | 2.1 이 "Nano 상태기계 상태" string, `trip_reason` 은 `string\|null` 이라고만 한다 | 펌웨어 상태기계의 실제 상태 이름 목록과 "트립 아님" 값(`null` 또는 `"NONE"` 중 하나)을 엣지 담당이 확정해 enum 으로 명시 (`docs/gateway-requests.md` #3) |
| 3 | `trip_reason` 문자열 목록과 화면 문구 | `OVER_TEMPERATURE` 하나. 화면은 `TRIPPED — OVER_TEMPERATURE (과온도)` 배너, 원인 셀은 "최고 온도 셀" 로 추정 | `src/api/mockData.js`, `src/hooks/cellStatus.js` 의 `TRIP_REASONS` | 2.1 이 "문자열로 정규화(숫자 코드도 문자열)" 라고만 하고 값 목록이 없다. TRIPPED 이벤트(2.2)의 `cell_id` 가 null 이라 원인 셀도 알 수 없다 | 펌웨어 trip 코드표를 문자열 enum 으로 (예: `OVER_TEMPERATURE`, `OVER_VOLTAGE`, `UNDER_VOLTAGE` …). 코드마다 화면 문구와 원인 셀 판단 방법을 함께 정하고, 가능하면 TRIPPED 이벤트에 원인 `cell_id` 를 넣어 달라. 정해지면 `TRIP_REASONS` 만 갱신한다 |
| 4 | `GET /runs/{id}/timeline` 응답 형태 | 목업: `{ run_id, items: [{ kind: "event", ...FaultEvent(payload 제외) }] }`, 시간순. **실제 Gateway(develop): `{ run_id, total, items: [{ type: "event"\|"ai_prediction"\|"ai_result", id, timestamp_utc, data: {…} }] }`.** 화면은 둘 다 받는다(`src/api/cells.js` `normalizeTimelineItem`) | `src/mocks/handlers/rest.js`, `src/api/cells.js` | 4.4 에 설명만 있고 응답 예시가 없다 | Gateway 형태로 확정(종류와 무관하게 `timestamp_utc` 하나, 종류별 필드는 `data`) → 확정되면 목업을 맞춘다 |
| 5 | telemetry `resolution=raw` 일 때 `agg` | `null` | `src/mocks/handlers/rest.js` | 4.3 이 "agg 는 resolution 이 raw 가 아닐 때만" 이라고만 하고 raw 일 때 응답값을 정하지 않았다 | `null` |
| 6 | 묶음(1s 이상) 집계의 `voltage_quality` | 과반이 `VALID` 면 `VALID`, 아니면 가장 많이 나온 비정상 값 | `src/mocks/handlers/rest.js` | 4.3 의 `agg` 는 측정값 집계만 정의하고 품질 필드 집계 규칙이 없다 | 과반 규칙. "하나라도 비정상이면 비정상" 이면 짧은 불량 구간 때문에 긴 묶음이 전부 비정상이 된다 |
| 7 | telemetry `cell=N` 응답 형태 | 셀별 배열 필드가 같은 이름의 **단일값**이 되고, 최상위에 `"cell": N`. 팩 단위 필드는 그대로 | `src/mocks/handlers/rest.js` | 4.3 이 "특정 셀만 (1~4). 해당 셀 필드만 반환" 이라고만 하고 형태가 없다 | 목업 형태(단일값 + 최상위 `cell`). 대안: 길이 4 배열 유지 + 다른 셀 `null`. 같은 필드가 파라미터에 따라 배열/단일값으로 바뀌는 게 싫다면 대안으로 (아래 예시 참고) |
| 8 | summary `residual_max` | `null` (산출 근거 없음) | `src/mocks/handlers/rest.js` | 4.2 예시에 필드는 있지만 어디서 계산하는지 없다 (`anomaly_score_max` 는 "null 제안" 이 있으나 `residual_max` 는 언급 없음) | 출처(엣지 ② 잔차 출력 등)가 정해질 때까지 `null` 허용을 명시 |
| 9 | online 판정 임계값 | 마지막 수신 후 10초 | `src/mocks/handlers/rest.js` | 4.1 주의와 8장 #11 이 [확정 필요] | 10초 (8장 #11 제안값 그대로) |
| 10 | WS 오류 코드 / 구독 ack | **오류 코드: 반영됨** — Gateway(PR #10)가 `INVALID_ACTION` / `INVALID_JSON` / `INVALID_MESSAGE` / `INVALID_TOPIC` / `INVALID_FILTER` 로 나눠 보낸다(2026-11-25 실측). 목업은 아직 모두 `INVALID_ACTION`(클라이언트는 `error` 메시지를 쓰지 않아 영향 없음). **남은 것: 구독 ack 여부** — Gateway·목업 모두 보내지 않음 | `src/mocks/handlers/ws.js` | 5.2 에 구독 확인 메시지가 없다 | 구독 성공 시 `{ "type": "subscribed", "topics": [...] }` ack 를 보낼지 결정 (`docs/gateway-requests.md` #2) |
| 11 | 목업 시나리오 종료 코드 | `1011`(서버가 끊음), `1013`(재접속 거부). **목업 전용** | `src/mocks/handlers/ws.js` | 5장이 "재연결: 지수 백오프" 만 정하고 서버 쪽 close code 를 정하지 않았다 | Gateway 가 쓰는 close code 를 정의. 특히 인증 실패(예: `1008`)는 클라이언트가 재연결을 멈춰야 하므로 구분이 필요 |
| 12 | REST 와 WS 의 `timestamp_utc` 가 같은 값인가 | 같다고 가정하고 개요 그래프 병합·중복 제거 키로 쓴다(ms 단위로 비교해 `.000Z` 표기 차이는 흡수) | `src/hooks/mergeSeries.js` | 4.3 은 `timestamp_utc` 가 InfluxDB 포인트 시각, 5.2 는 "저장된 샘플과 동일 형식" 이라고만 해서, 두 경로가 같은 시각 값을 준다는 보장이 명시돼 있지 않다 | 둘 다 엣지 샘플 시각(`sample_at`)을 그대로 쓰도록 명시. 다르면 같은 샘플이 그래프에 두 번 그려진다 |
| 13 | InfluxDB 반영 지연 | 지연 길이와 무관하게 동작하도록 만들었다. WS 로 받은 샘플을 바로 쌓고, REST 가 늦게 와도 병합한다 | `src/hooks/useRealtimeTelemetry.js` | 3.2 가 PostgreSQL 저장 → InfluxDB 쓰기(`influx_synced_at`) → WS 푸시 순서만 정하고 InfluxDB 반영 지연의 상한을 정하지 않았다 | 보통 지연과 최대 지연(초)을 알려 달라. 지연이 5분을 넘으면 백필 구간이 비어 보이므로 그때는 백필 소스를 PostgreSQL 로 바꾸는 논의가 필요 |
| 14 | 개요 창이 볼 run 을 찾는 방법 | 아직 고정값(`App.jsx`). 제안만 있음 | `src/App.jsx` | 장비당 OPEN run 이 하나뿐인지, run 이 없을 때 어떻게 생기는지(8장 #7 "run 자동 생성 주체" [확정 필요])가 정해지지 않았다 | `GET /devices/{id}/runs?status=OPEN&limit=1` 의 첫 항목. OPEN run 이 없으면 "진행 중인 실험 없음" 표시. 장비당 OPEN run 은 하나라는 규칙을 명시 |
| 15–17 | ~~로그인 경로·응답 형식 / 계정 저장·JWT 서명 키 / 인증 실패 시 클라이언트 동작~~ | **로그인은 미구현으로 결정(2026-11-25) — 대시보드에는 목업/개발용 구현만 남아 있다.** 세 항목은 확인 목록에서 뺐다 | — | — | WS 인증·close code 는 `docs/gateway-requests.md` #2 |
| 19 | `GET /runs/{id}/telemetry/latest` 응답 형태 | 목업은 샘플을 바로 준다. 실제 Gateway 는 `{ run_id, item }`. 클라이언트(`unwrapLatest`)가 둘 다 받는다 — `item` 키가 있으면 `item` | `src/api/cells.js`, `src/mocks/handlers/rest.js` | 4.3 이 "마지막 샘플 1건" 이라고만 하고 예시가 없다 | Gateway 형태 `{ run_id, item }` 유지(샘플 없음을 `item: null` 로 구분 가능). 확정되면 목업을 그 형태로 맞춘다 |
| 20 | 집계 버킷 시각·버킷 결측 판정 | 목업: 버킷 **시작** 시각, OK 샘플이 하나도 없을 때만 `MISSING_TELEMETRY`. 실제 Gateway: 버킷 **끝** 시각(InfluxDB `aggregateWindow` 기본), 버킷 마지막 샘플의 `record_status` | `src/mocks/handlers/rest.js` | 4.3 이 `resolution`·`agg` 만 정하고 버킷 시각과 품질 필드 집계 규칙이 없다 | 시작 시각 + "OK 샘플이 하나라도 있으면 OK" (`docs/gateway-requests.md` #5) |
| 18 | 셀 상태 판정 임계값 (절대 + 셀 간 상대) | 절대: 40 °C 경고 / 45 °C 이상. 상대(다른 셀 평균 대비): 온도 +5 °C 경고 / +10 °C 이상, 전압 −0.05 V 경고 / −0.10 V 이상. 비교 셀 2개 이상일 때만 | `src/hooks/cellStatus.js` 의 `THRESHOLDS` | v0.1 에 판정 임계값이 없고, 셀 간 편차 기준은 아예 없다. ADR-006 은 "등가회로 잔차 + EWMA" 방향 | 목업 정상 데이터에서 고장 구간 밖 최대 편차는 온도 +2.1 °C, 전압 −0.009 V 라 여유가 있다. 실측 데이터로 정상 편차 분포를 보고 정한다. 잔차·EWMA 가 엣지/서버에서 오면 상대 비교를 그쪽으로 대체 |

**#7 예시 — `GET /runs/{id}/telemetry?cell=3&resolution=1m`** (목업 구현 형태, 명세 보강 후보)

```json
{
  "run_id": "run-20261118-001",
  "cell": 3,
  "resolution": "1m",
  "agg": "mean",
  "items": [
    { "timestamp_utc": "…", "record_status": "OK",
      "cell_voltage_v": 1.52, "cell_temperature_c": 26.4, "temperature_quality": "VALID",
      "voltage_quality": "VALID", "pack_current_a": null, "current_quality": "INA219_UNAVAILABLE",
      "charge_commanded": false, "discharge_commanded": true }
  ],
  "has_more": false
}
```

### 셀 상태 판정 규칙 (개요·셀 상태 공용, `src/hooks/cellStatus.js`)

셀 카드의 색·배지와 그 아래 **판정 이유 문장**(예: "다른 셀보다 7.4°C 높음")은 아래 규칙에서 나온다. 모두 검사하고 가장 나쁜 상태를 쓴다.
임계값은 전부 **[v0.1 미정의 — 팀 확인 필요]** (아래 표 #18).

| 순서 | 규칙 | 경고 | 이상 |
|---|---|---|---|
| 0 | 전압·온도 값이 없음 (결측 슬롯, 품질 `MISSING` 으로 값이 없는 경우 포함) | — | — (회색 "확인 불가") |
| 1 | 품질 플래그 (명세 2.1): `voltage_quality` / `temperature_quality` ≠ `VALID` | **배지 영향 없음** — 아래 "품질 플래그는 배지와 분리" | — |
| 2 | 절대 온도 | 40 °C 이상 | 45 °C 이상 |
| 3 | **셀 간 상대 비교** — 그 셀 온도 − 다른 셀 평균 | +5 °C 이상 | +10 °C 이상 |
| 3 | **셀 간 상대 비교** — 다른 셀 평균 − 그 셀 전압 | 0.05 V 이상 낮음 | 0.10 V 이상 낮음 |
| 4 | `controller_state = TRIPPED`, 또는 상태가 정상 목록(`NORMAL`/`CHARGING`/`DISCHARGING`)이 아니면서 `trip_reason` 이 의미 있는 값(`null`·`""`·`"NONE"` 아님) | 화면 상단 빨간 배너 `TRIPPED — <trip_reason>` | 원인 셀(과온도면 최고 온도 셀) 빨간 테두리 |

- 상대 비교는 같은 팩·같은 전류를 받는 셀끼리 비교하므로 충방전에 따른 공통 변화가 상쇄되고, 한 셀만 벗어나는 **열화 초기**를
  절대 임계값보다 먼저 잡는다(`cell3-degrading` 에서 40 °C 도달 약 50초 전부터 경고). ADR-006 의 등가회로 잔차 + EWMA 가 들어오기 전까지의 단순 대용이다.
- 비교할 다른 셀 값이 2개 이상일 때만 상대 비교를 한다(셀 2 온도 결측 등으로 1:1 비교가 되는 것을 막는다).
- 개요 창은 매초 최신 샘플, 셀 상태 창은 마지막으로 **완결된** 10초 묶음 평균으로 판정한다. TRIPPED 는 개요 창은 마지막 정상 샘플,
  셀 상태 창은 `GET /runs/{id}/telemetry/latest` 로 본다(10초 묶음에는 `controller_state` 가 없다).
- 목업 `normal` 에서는 고장 구간 밖 경고·이상이 0건이다(24시간 전체, 품질 불량 샘플 포함 확인).

**결정: 품질 플래그는 배지(셀 상태)와 분리한다.**

- 배지는 "셀 상태", 품질 플래그는 "측정 신뢰도"다. 둘을 섞지 않는다. 품질 불량은 배지를 주황으로 올리지 않는다.
- 근거: ADR-006 은 센서 품질이 불확실하면 **관련 동작을 금지**하는 것으로 품질을 별도 취급하고, 그것을 "이상" 으로 판정하지 않는다.
  명세 1.4 의 "품질이 나쁘면 관련 동작 금지" 도 같은 뜻이다. "관련 동작 금지" 와 "이상 판정" 은 다른 얘기다.
- **"관련 동작 금지" 는 지킨다:** 품질이 `VALID` 가 아닌 값은 판정에 쓰지 않는다. 전압 품질이 불량이면 그 셀의 전압 규칙을 건너뛰고,
  다른 셀의 상대 비교 기준값에서도 뺀다(온도도 같다). 값이 아예 없으면 규칙 0 의 "확인 불가".
- **품질 정보는 카드에 표시하되 판정과 분리한다:** 카드 안에 `품질: 전압 AREF_INVALID` 줄을 **주황 글자**로 따로 보여 주고(두 화면 모두),
  판정 이유 목록에는 `전압 품질 AREF_INVALID — 전압 판정 제외` 를 남긴다. 배지·카드 테두리 색은 바뀌지 않는다.
- `judgeCells` 는 셀마다 `status`(배지)·`reasons`(이유 문장)와 별도로 `qualityIssues: [{ field, quality }]` 를 돌려준다.

### 확정: 개요 창 실시간 그래프의 롤링 윈도우 — (b) 진입 시 REST 백필 + WS 이어 붙이기

- **윈도우 5분** (1Hz raw 300포인트).
- **진입 시 `GET /runs/{id}/telemetry?from=<now-5분>&resolution=raw` 를 1회** 받아 그래프를 채우고, 이후 WebSocket 으로 이어 붙인다.
- **WS 백필 메시지는 만들지 않는다.** v0.1 5장에 없는 메시지라 계약 변경이 된다. 백필은 v0.1 안에서(REST) 끝낸다.

병합 방식 (`src/hooks/mergeSeries.js`, `useRealtimeTelemetry.js`)

- REST 는 InfluxDB 를 읽고(4.3), WS 는 PostgreSQL 저장 직후 푸시된다(3.2). 가장 최근 몇 초는 REST 에 아직 없을 수 있으므로
  "REST 마지막 시각 이후만 WS" 로 자르지 않는다.
- 소켓과 REST 를 동시에 시작한다. WS 로 온 샘플은 도착 즉시 그래프 데이터에 쌓고(= 버퍼), REST 가 오면
  `timestamp_utc` 를 키로 병합·중복 제거·시각순 정렬한다. 같은 시각이면 먼저 들어온 쪽을 유지한다. 순서와 무관하게 결과가 같다.
- 가장 최신 샘플 기준 5분 밖은 버린다. `deviceId`·`runId` 가 바뀌면 그래프·최신값·백필 상태를 초기화한다.
- **백필이 실패해도 실시간은 계속 돈다.** 백필 실패는 "데이터 수신 중단"(stale)이 아니다. 그래프 제목 옆에 "이전 5분을 불러오지 못해 실시간만 표시" 만 띄운다.
- 실시간이 먼저 흐르면 그래프는 바로 그리고, 제목 옆에 "이전 5분 불러오는 중…" 만 작게 띄운다. 별도의 전체 로딩 화면은 두지 않는다.
- 남은 Gateway 확인 사항은 위 표 #12(timestamp 동일성), #13(InfluxDB 반영 지연), #14(run 찾기).

---

## 개발용 API 목업 (MSW)

API Gateway 가 나오기 전까지 [MSW](https://mswjs.io) 3.x 로 REST 와 WebSocket 을 가로채서
화면 개발을 진행한다. 앱 코드는 실제 주소(`/api/v1` — Vite 프록시 경유,
`ws://localhost:3000/api/v1/ws`)를 그대로 쓰고, 목업은 `src/mocks/` 와 `src/api/mockData.js` 에만 둔다.

- **켜고 끄기:** `VITE_USE_MOCK=true` 는 전부 목업, `auth` 는 로그인만 목업(나머지는 실제 Gateway), `false` 는 목업 없음. 서버 배포본(Dockerfile)은 `auth`.
- **목업을 끈 빌드:** 워커는 `main.jsx` 의 `VITE_USE_MOCK` 분기 안에서 동적 import 하므로 번들에 들어가지 않는다.
  `public/mockServiceWorker.js` 는 `vite.config.js` 의 `excludeMswWorker` 플러그인이 빌드 결과(`dist/`)에서 지운다.
- **WS 핸들러 주소는 정확히 지정한다.** 와일드카드로 넓게 잡으면 Vite HMR 소켓까지 잡힐 수 있다.
- **훅과 컴포넌트는 목업의 존재를 모른다.** 항상 진짜 API 를 부르고 MSW 가 가로챈다.
- **목업 로그인 계정:** `.env.development` 의 `VITE_MOCK_ADMIN_ID` / `VITE_MOCK_ADMIN_PW` (기본 `admin` / `cellguard-dev`). 목업 전용 평문 비교다. 목업을 켠 배포본에서는 이 값이 번들(브라우저)에 그대로 들어가므로 실제 비밀번호를 쓰지 않는다.
  목업 토큰은 서명 없는 가짜이며, 다른 목업 API 는 토큰을 검사하지 않는다.
- **과거 데이터 24시간:** 첫 요청 때 86,400개 샘플을 한 번에 만든다(측정: 약 0.5~0.9초, 힙 약 46MB, 1회). HEAT 고장 주입은 첫 조회 약 12시간 전과 약 20분 전 2회.

### 목업 시나리오

URL 에 `?mock_scenario=<이름>` 을 붙이고 새로고침한다 (또는 `.env.development.local` 에 `VITE_MOCK_SCENARIO=<이름>`).

| 이름 | 동작 |
|---|---|
| `normal` (기본) | 1초마다 텔레메트리. 과거 24시간에 셀 3 HEAT 주입 구간(40 °C 초과) 2회 포함 |
| `stop-after-10s` | 10개 보낸 뒤 소켓은 연 채 침묵 → 약 5초 뒤 "데이터 수신 중단" 배너 |
| `drop-connection` | 5초 뒤 서버가 끊고 20초간 재접속 거부 → 재연결 지수 백오프(1→2→4→8→15초) |
| `cell3-degrading` | 셀 3 ESR 열화. 첫 조회 1분 전부터 시작. 다른 셀보다 +5 °C 에서 곧바로 경고(상대 비교) → 40 °C → 45 °C(이상) → 50 °C 에서 TRIPPED(약 2분) |
| `cell3-degrading-fast` | 데모용. 열화가 이미 진행된 상태(첫 조회 때 셀 3 약 48 °C)에서 시작 → 약 15초 뒤 TRIPPED 배너. 기다릴 필요 없음 |
| `slow-backfill` | `GET /runs/{id}/telemetry` 를 3초 늦게 응답 → 개요 창 백필보다 WS 가 먼저 흐르는 상황 (`?__delay=3000` 과 같은 효과) |
| `backfill-error` | `GET /runs/{id}/telemetry` 가 항상 500 → 백필이 실패해도 실시간이 도는지 (`__mock/error` 와 같은 응답) |

`slow-backfill` / `backfill-error` 는 셀 상태 창의 telemetry 조회에도 똑같이 적용된다.

검증용: 모든 REST 경로에 `?__delay=3000` 을 붙이면 늦게 응답하고, `GET /api/v1/__mock/error` 는 항상 500 을 준다.

### 팀 합의: 실시간 프로토콜은 "원시 WebSocket + JSON" 으로 고정한다

대시보드와 API Gateway 사이의 실시간 채널은 브라우저 기본 `WebSocket` 위에 JSON 메시지를
주고받는 방식으로 고정한다 (예: `{"action":"subscribe",...}` → `{"type":"telemetry","data":...}`).
Socket.IO 나 STOMP/SockJS 로 바꾸면 클라이언트 코드와 목업을 다시 짜야 하며,
특히 Socket.IO 로 가면 MSW 쪽에 `@mswjs/socket.io-binding` 이 추가로 필요해진다.
프로토콜을 바꾸려면 먼저 팀에서 합의한다.

### 주의: MSW 는 CORS 문제를 가려준다

목업 중에는 다른 origin(`localhost:3000`)으로 가는 요청도 브라우저 안에서 응답되므로
CORS 오류가 나지 않는다. **실제 Gateway 로 붙는 순간 CORS 가 드러난다.** 그때는 둘 중 하나가 필요하다.

- Gateway 에서 개발 origin(`http://localhost:5173`)을 허용하는 CORS 설정
- 또는 Vite `server.proxy` 로 `/api` 를 Gateway 로 넘기고 `VITE_API_BASE_URL=/api/v1` 처럼 같은 origin 요청으로 바꾸기
  (WS 도 넘기려면 proxy 에 `ws: true`)

### 통합 문제가 생기면: `msw/vite` 플러그인

지금은 `npx msw init public/ --save` + `setupWorker` 방식이다. 워커 스크립트 서빙이나 HMR 과의
통합에서 문제가 생기면 MSW 3.x 의 Vite 플러그인(`import { msw } from 'msw/vite'`, `virtual:msw`)으로
넘어갈 수 있다. 이 플러그인은 워커 스크립트를 직접 서빙하므로 `public/` 에 파일이 생기지 않는다.
(아직 이 프로젝트에서 HMR 동작은 검증하지 않았다.)

---

## React + Vite (템플릿 원문)

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
