# CellGuard Dashboard

## 현재 상태 요약 (팀 공유용, 2026-11-24 기준)

API Gateway·DB 담당자가 합류하기 전까지, 대시보드는 **API 명세서 v0.1(확정)** 을 그대로 흉내 내는
MSW 목업 위에서 개발하고 있다. 화면 코드는 진짜 API 만 부르고, 목업은 브라우저 안에서 그 요청을 가로챈다.

### 화면

| 화면 | 하는 일 |
|---|---|
| **로그인** | 관리자 로그인. 토큰이 없으면 이 화면만 보이고, 개요·셀 상태는 렌더되지 않는다(소켓·폴링도 시작 안 함). 로그아웃·만료(`expires_at`)·토큰 삭제·API 401 이면 이 화면으로 돌아온다. |
| **개요** | 진입 시 REST(`/runs/{id}/telemetry`)로 최근 5분을 채우고(백필), 이후 WebSocket(`/api/v1/ws`)으로 1초마다 이어 붙여 셀 4개의 전압·온도·품질 카드와 실시간 전압 그래프(x축 `-5분 … 지금`)를 그린다. 수신이 5초 끊기면 "데이터 수신 중단" 배너, 소켓이 끊기면 지수 백오프로 재연결하고 재연결 시 백필을 다시 불러 끊긴 구간을 채운다. |
| **셀 상태** | REST 로 run 요약(`/runs/{id}/summary`)·run 상세(`/runs/{id}`)·최근 시계열을 10초마다 받아 요약 카드 4개, 셀별 상태 배지를 그린다. 전압 추이 그래프는 기간별로 따로 받는다(10m=`1s`, 1h=`10s`, 6h=`1m`, 24h=`5m`, x축은 KST 시각). |

### 파일 역할

| 파일 | 역할 |
|---|---|
| `src/main.jsx` | 개발 모드 + `VITE_USE_MOCK=true` 일 때만 MSW 워커를 켠 뒤 렌더한다 |
| `src/App.jsx` | 세션이 없으면 로그인 화면, 있으면 탭 전환(개요 / 셀 상태) + 계정명·로그아웃. `deviceId`·`runId` 는 아직 고정값 |
| `src/pages/LoginPage.jsx` · `OverviewPage.jsx` · `CellDetailPage.jsx` | 세 화면 |
| `src/auth/session.js` · `useSession.js` | 토큰 저장소(메모리 + `localStorage.cg_token` / `cg_token_expires_at`). 1초마다 만료·삭제 확인 |
| `src/components/TimeSeriesChart.jsx` · `chartScale.js` | 두 화면 공용 시계열 차트. x축(상대/KST 절대)·y축 눈금·결측 구간 끊기는 `chartScale.js` 한 곳에 있다 |
| `src/hooks/useRealtimeTelemetry.js` | 개요 창 WS 구독·재연결·수신 중단 판정, 진입 시 REST 백필 |
| `src/hooks/mergeSeries.js` | 백필(REST)과 실시간(WS)을 `timestamp_utc` 키로 병합·중복 제거·시각순 정렬·5분 초과분 제거 |
| `src/hooks/useCellData.js` | 셀 상태 창 REST 폴링, 명세 2.1 배열 → 셀 객체 변환(`normalizeCells`), 최신 샘플로 TRIPPED 확인 |
| `src/hooks/cellStatus.js` | 셀 상태 판정(`judgeCells`: 절대 + 셀 간 상대, 이유 문장 포함), TRIPPED 판단(`tripInfo`). 두 화면 공용 |
| `src/api/client.js` · `cells.js` · `auth.js` · `wsUrl.js` | axios 클라이언트(6장 오류 형식 처리, 토큰 첨부, 401 이면 세션 삭제), v0.1 REST 경로 함수, 인증 경로(제안), WS 주소 |
| `src/api/mockData.js` | 목업 데이터. v0.1 필드 이름 그대로인 **상태 있는 시뮬레이터**(24시간 과거 + 실시간 1초씩) |
| `src/mocks/handlers/rest.js` · `ws.js` · `auth.js` | v0.1 4장·5장 핸들러 + 인증 제안 경로. 집계·필터·오류 응답을 실제 서버처럼 계산 |
| `src/mocks/scenarios.js` · `browser.js` | 목업 시나리오 스위치, 워커 구성 |
| `public/mockServiceWorker.js` | `msw init` 생성 파일. 빌드 결과에서는 `vite.config.js` 플러그인이 제거 |

### Gateway 가 나오면 바꿀 것

`VITE_USE_MOCK=false` 가 출발점이지만 **그것 하나로 끝나지 않는다.** 화면 코드는 고칠 필요가 없고, 아래는 설정·연동 항목이다.

1. **`.env.development` 의 `VITE_USE_MOCK=false`.** 목업이 꺼지고 요청이 실제 주소로 나간다.
2. **주소 확인.** Gateway 가 `localhost:3000` 이 아니면 `VITE_API_BASE_URL`, `VITE_WS_URL` 을 바꾼다.
3. **CORS.** 목업은 CORS 를 가려준다. Gateway 에서 `http://localhost:5173` 을 허용하거나,
   Vite proxy(`/api` → Gateway)로 같은 origin 요청으로 바꾼다. proxy 로 WS 까지 넘기려면 `vite.config.js` 의 proxy 에 `ws: true` 가 필요하다.
4. **프로덕션 경로 불일치 — 배포 전에 반드시 맞출 것.**
   - 지금 Dockerfile 은 `VITE_API_BASE_URL=/api` 로 빌드하고, `nginx.conf` 는 `/api/xxx` 를 `gateway:3000/xxx` 로 넘긴다(`/api` 를 떼고 넘김).
   - 그래서 브라우저의 `/api/runs/…` 가 Gateway 에는 `/runs/…` 로 도착한다. v0.1 경로는 `/api/v1/runs/…` 라서 맞지 않는다.
   - WS 도 `VITE_WS_URL` 이 없어서 `/api` + `/ws` = `/api/ws` 로 추론되고, Gateway 에는 `/ws` 로 도착한다(v0.1 은 `/api/v1/ws`).
   - 맞추는 방법 예: 빌드 시 `VITE_API_BASE_URL=/api/v1` 로 두고 nginx 에서 `rewrite` 를 빼서 경로를 그대로 넘긴다. Gateway 담당자와 함께 정한다.
5. **인증.** v0.1 1.4 는 개발 환경에서 헤더 생략을 허용하고 운영에서 JWT 필수다. 대시보드에는 로그인 화면이 있고 토큰을 Bearer 로 붙인다.
   지금 인증은 **목업이 흉내만 낸다.** Gateway 쪽에서 아래가 필요하다.
   - **`POST /api/v1/auth/login` · `POST /auth/logout` · `GET /auth/me` 구현.** v0.1 에 없는 경로라 먼저 팀과 경로·응답 형식을 합의한다(아래 표 #15).
     대시보드가 기대하는 형식: 로그인 `{ username, password }` → `{ token, expires_at }`, me → `{ username, role }`, 실패는 6장 형식 `401 UNAUTHORIZED`.
   - **계정과 비밀번호 해시.** 계정은 1~2개라 DB 테이블 없이 Gateway 설정 파일·환경변수에 둔다(아키텍처 명세서 6.1 "선택 기능"). 비밀번호는 평문 금지,
     **Argon2id(권장) 또는 bcrypt 해시**만 저장하고 로그인 시 해시로 비교한다. 목업(`src/mocks/handlers/auth.js`)은 `.env.development` 의
     `VITE_MOCK_ADMIN_ID` / `VITE_MOCK_ADMIN_PW` 와 **평문 비교**하는데, 목업 전용이다.
   - **JWT 발급·검증은 Gateway 책임.** 서명 키는 Gateway 의 비밀 설정에만 둔다. **프론트(번들·`.env`의 `VITE_*`)에 서명 키를 두면 안 된다** — `VITE_*` 값은 브라우저로 그대로 나간다.
     목업 토큰은 서명 없는 가짜(`alg: "none"`)다. 프론트는 토큰을 해석하지 않고 `expires_at` 만 본다.
   - **모든 API 에서 토큰 검증 후 401.** 목업은 `/auth/me` 외에는 토큰을 검사하지 않아서 로그인 없이도 응답한다(정상). 실제 Gateway 는 토큰 없음·만료·서명 불일치에
     `401 UNAUTHORIZED` 를 돌려줘야 하고, 그러면 `client.js` 인터셉터가 토큰을 지워 로그인 화면으로 보낸다.
   - **WebSocket 인증.** v0.1 5장 "Authorization 헤더 또는 `?token=` 쿼리 (결정 필요)". 브라우저 WebSocket 은 헤더를 못 붙이므로 쿼리 방식이면 `wsUrl.js` 에 토큰을 붙여야 한다. 지금은 붙이지 않는다(아래 표 #17).
6. **장비·run 선택.** `App.jsx` 의 `cellguard-001` / `run-20261118-001` 은 목업 값이다. 실제 Gateway 에서는
   `GET /devices`, `GET /devices/{id}/runs` 로 고르는 UI 가 필요하다.
7. **아래 "팀 확인 필요" 표의 값이 확정되면** 그에 맞춰 핸들러와 화면(특히 `cellStatus.js` 의 임계값·trip 문구)을 고친다.

### 남은 미구현

- **화면:** 장비 선택 드롭다운, 연결 상태 배지(`/devices/{id}/health`), 이벤트 타임라인, 고장 주입 이력, AI 판정 패널,
  열화 추세·잔여 수명, 배포 이력, 데이터 품질 표시 등 v0.1 7장의 화면 요소 대부분.
- **개요 창의 run 자동 선택:** 지금은 `App.jsx` 의 고정 `runId`. `GET /devices/{id}/runs?status=OPEN` 으로 찾는 방식은 팀 확인 후 구현(아래 #14).
- **목업 핸들러:** 화면에서 아직 쓰지 않아 만들지 않았다. 화면이 필요해지면 v0.1 형식대로 추가한다.
  - 4.3 `GET /telemetry/aggregate`
  - 4.5 자가진단·진단 로그 전체 (`/health-reports`, `/diagnostics`)
  - 4.6 AI 분석 결과 전체 (`/ai-results`, `/degradation`, `/rul`, `/anomalies`)
  - 4.7 모델 레지스트리·OTA 전체, `/packs/{id}/calibration`
  - 4.8 내보내기 (`/exports/*`), `/artifacts`
  - WS 서버 → 클라이언트 중 `ai_prediction`, `ai_result`, `device_status`, `ota_status` (`telemetry`, `event`, `pong`, `error` 만 구현)
- **인증의 남은 부분:** WS 연결에 토큰 붙이기(#17 결정 후), 역할(`role`)별 화면 제한(지금은 로그인하면 전부 보임).

---

## 팀 확인 필요 (v0.1 미정의)

명세서 v0.1 은 확정이다. 아래 값은 **v0.1 에 정의가 없어서 대시보드 목업에서 임시로 정했다.**
Gateway 담당자에게 핸들러를 넘길 때 이 표를 같이 주고 확인받는다.
코드에는 모두 `[v0.1 미정의 — 팀 확인 필요]` 주석이 붙어 있다(`grep -rn "v0.1 미정의" src`).

| # | 항목 | 임시로 정한 값 | 파일 | v0.1 에서 비어 있는 곳 | 제안값 |
|---|---|---|---|---|---|
| 1 | `temperature_quality` enum | `VALID` / `MISSING` 만 사용. summary 의 `temperature_saturated_samples` 는 `SATURATED` 를 가정해 셈(목업은 항상 0) | `src/api/mockData.js`, `src/mocks/handlers/rest.js` | 2.1 이 `array<enum>(4)` 라고만 하고 값 목록이 없다 (전압·전류 품질은 목록이 있음) | `VALID` / `MISSING` / `SATURATED` / `OUT_OF_RANGE`. `SATURATED` 는 4.2 `data_quality.temperature_saturated_samples` 가 이미 전제하고 있다 |
| 2 | `controller_state` 값 | `DISCHARGING` / `CHARGING` / `TRIPPED` | `src/api/mockData.js` | 2.1 이 "Nano 상태기계 상태" string 이라고만 한다 | 펌웨어 상태기계의 실제 상태 이름 목록을 엣지 담당이 확정해 enum 으로 명시 |
| 3 | `trip_reason` 문자열 목록과 화면 문구 | `OVER_TEMPERATURE` 하나. 화면은 `TRIPPED — OVER_TEMPERATURE (과온도)` 배너, 원인 셀은 "최고 온도 셀" 로 추정 | `src/api/mockData.js`, `src/hooks/cellStatus.js` 의 `TRIP_REASONS` | 2.1 이 "문자열로 정규화(숫자 코드도 문자열)" 라고만 하고 값 목록이 없다. TRIPPED 이벤트(2.2)의 `cell_id` 가 null 이라 원인 셀도 알 수 없다 | 펌웨어 trip 코드표를 문자열 enum 으로 (예: `OVER_TEMPERATURE`, `OVER_VOLTAGE`, `UNDER_VOLTAGE` …). 코드마다 화면 문구와 원인 셀 판단 방법을 함께 정하고, 가능하면 TRIPPED 이벤트에 원인 `cell_id` 를 넣어 달라. 정해지면 `TRIP_REASONS` 만 갱신한다 |
| 4 | `GET /runs/{id}/timeline` 응답 형태 | `{ run_id, items: [{ kind: "event", ...FaultEvent(payload 제외) }] }`, 시간순 | `src/mocks/handlers/rest.js` | 4.4 에 설명만 있고 응답 예시가 없다 | 목업 형태 유지 + `kind` enum `event` / `ai_prediction`. 정렬 기준 시각 필드를 종류와 무관하게 하나로 통일 |
| 5 | telemetry `resolution=raw` 일 때 `agg` | `null` | `src/mocks/handlers/rest.js` | 4.3 이 "agg 는 resolution 이 raw 가 아닐 때만" 이라고만 하고 raw 일 때 응답값을 정하지 않았다 | `null` |
| 6 | 묶음(1s 이상) 집계의 `voltage_quality` | 과반이 `VALID` 면 `VALID`, 아니면 가장 많이 나온 비정상 값 | `src/mocks/handlers/rest.js` | 4.3 의 `agg` 는 측정값 집계만 정의하고 품질 필드 집계 규칙이 없다 | 과반 규칙. "하나라도 비정상이면 비정상" 이면 짧은 불량 구간 때문에 긴 묶음이 전부 비정상이 된다 |
| 7 | telemetry `cell=N` 응답 형태 | 셀별 배열 필드가 같은 이름의 **단일값**이 되고, 최상위에 `"cell": N`. 팩 단위 필드는 그대로 | `src/mocks/handlers/rest.js` | 4.3 이 "특정 셀만 (1~4). 해당 셀 필드만 반환" 이라고만 하고 형태가 없다 | 목업 형태(단일값 + 최상위 `cell`). 대안: 길이 4 배열 유지 + 다른 셀 `null`. 같은 필드가 파라미터에 따라 배열/단일값으로 바뀌는 게 싫다면 대안으로 (아래 예시 참고) |
| 8 | summary `residual_max` | `null` (산출 근거 없음) | `src/mocks/handlers/rest.js` | 4.2 예시에 필드는 있지만 어디서 계산하는지 없다 (`anomaly_score_max` 는 "null 제안" 이 있으나 `residual_max` 는 언급 없음) | 출처(엣지 ② 잔차 출력 등)가 정해질 때까지 `null` 허용을 명시 |
| 9 | online 판정 임계값 | 마지막 수신 후 10초 | `src/mocks/handlers/rest.js` | 4.1 주의와 8장 #11 이 [확정 필요] | 10초 (8장 #11 제안값 그대로) |
| 10 | WS 오류 코드 / 구독 ack | 알 수 없는 topic·action·JSON 오류 모두 `INVALID_ACTION`. subscribe 성공 응답(ack)은 보내지 않음 | `src/mocks/handlers/ws.js` | 5.2 의 오류 예시가 `INVALID_ACTION` 하나뿐이고, 오류 코드 목록과 구독 확인 메시지가 없다 | 오류 코드 분리(`INVALID_ACTION`, `INVALID_TOPIC`, `INVALID_FILTER`) + 구독 성공 시 `{ "type": "subscribed", "topics": [...] }` ack |
| 11 | 목업 시나리오 종료 코드 | `1011`(서버가 끊음), `1013`(재접속 거부). **목업 전용** | `src/mocks/handlers/ws.js` | 5장이 "재연결: 지수 백오프" 만 정하고 서버 쪽 close code 를 정하지 않았다 | Gateway 가 쓰는 close code 를 정의. 특히 인증 실패(예: `1008`)는 클라이언트가 재연결을 멈춰야 하므로 구분이 필요 |
| 12 | REST 와 WS 의 `timestamp_utc` 가 같은 값인가 | 같다고 가정하고 개요 그래프 병합·중복 제거 키로 쓴다(ms 단위로 비교해 `.000Z` 표기 차이는 흡수) | `src/hooks/mergeSeries.js` | 4.3 은 `timestamp_utc` 가 InfluxDB 포인트 시각, 5.2 는 "저장된 샘플과 동일 형식" 이라고만 해서, 두 경로가 같은 시각 값을 준다는 보장이 명시돼 있지 않다 | 둘 다 엣지 샘플 시각(`sample_at`)을 그대로 쓰도록 명시. 다르면 같은 샘플이 그래프에 두 번 그려진다 |
| 13 | InfluxDB 반영 지연 | 지연 길이와 무관하게 동작하도록 만들었다. WS 로 받은 샘플을 바로 쌓고, REST 가 늦게 와도 병합한다 | `src/hooks/useRealtimeTelemetry.js` | 3.2 가 PostgreSQL 저장 → InfluxDB 쓰기(`influx_synced_at`) → WS 푸시 순서만 정하고 InfluxDB 반영 지연의 상한을 정하지 않았다 | 보통 지연과 최대 지연(초)을 알려 달라. 지연이 5분을 넘으면 백필 구간이 비어 보이므로 그때는 백필 소스를 PostgreSQL 로 바꾸는 논의가 필요 |
| 14 | 개요 창이 볼 run 을 찾는 방법 | 아직 고정값(`App.jsx`). 제안만 있음 | `src/App.jsx` | 장비당 OPEN run 이 하나뿐인지, run 이 없을 때 어떻게 생기는지(8장 #7 "run 자동 생성 주체" [확정 필요])가 정해지지 않았다 | `GET /devices/{id}/runs?status=OPEN&limit=1` 의 첫 항목. OPEN run 이 없으면 "진행 중인 실험 없음" 표시. 장비당 OPEN run 은 하나라는 규칙을 명시 |
| 15 | 로그인 경로·응답 형식 | `POST /api/v1/auth/login` `{ username, password }` → `{ token, expires_at }`, `POST /auth/logout` → 204, `GET /auth/me` → `{ username, role }`. 토큰 유효 8시간(목업) | `src/mocks/handlers/auth.js`, `src/api/auth.js` | v0.1 4장에 인증 경로가 없다(문서 상태 줄: 관리자 인증 엔드포인트는 「제안」 예정). 8장 #2 "JWT 는 후속" | 목업 형식 그대로. `expires_at` 은 꼭 넣어 달라(프론트가 만료를 판단하는 유일한 값). `role` enum(`admin` / 조회 전용 등)도 정한다 |
| 16 | 관리자 계정 저장 방식·JWT 서명 키 관리 | 계정은 설정 파일·환경변수(DB 테이블 없음), 비밀번호는 해시. 서명 키는 Gateway 비밀 설정 | (Gateway) | 8장 #6 은 `admins` 테이블(id, pw_hash, role)을 제안하는데, 이번 방침(계정 1~2개 → DB 없이 설정)과 다르다. 서명 키 관리 주체·교체 절차가 없다 | 설정 파일 + Argon2id 해시. 서명 키 생성·보관·교체는 Gateway 담당이 맡고 프론트에는 절대 두지 않는다. 8장 #6 을 이 방식으로 갱신할지 확인 |
| 17 | 인증 실패 시 클라이언트 동작 | REST 401 → 토큰 삭제 + 로그인 화면. WS 는 토큰을 보내지 않고, 인증 실패를 구분하지 않아 계속 재연결한다(로그인 화면으로 가면 소켓은 닫힘) | `src/api/client.js`, `src/hooks/useRealtimeTelemetry.js` | 5장이 WS 인증 방식(헤더 / `?token=`)을 "결정 필요" 로 두었고, 인증 실패 close code 가 없다(#11 과 연결) | WS 는 `?token=<단기 토큰>`(8장 #9 제안). 인증 실패는 전용 close code(예: `1008` 또는 `4401`)로 닫고, 클라이언트는 그 코드면 재연결을 멈추고 로그아웃한다 |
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
| 4 | `controller_state = TRIPPED` 또는 `trip_reason` 있음 | 화면 상단 빨간 배너 `TRIPPED — <trip_reason>` | 원인 셀(과온도면 최고 온도 셀) 빨간 테두리 |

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
화면 개발을 진행한다. 앱 코드는 실제 주소(`http://localhost:3000/api/v1`,
`ws://localhost:3000/api/v1/ws`)를 그대로 쓰고, 목업은 `src/mocks/` 와 `src/api/mockData.js` 에만 둔다.

- **켜고 끄기:** `.env.development` 의 `VITE_USE_MOCK=true` 일 때만 개발 서버에서 워커가 켜진다.
- **프로덕션:** 워커는 `main.jsx` 의 `import.meta.env.DEV` 분기 안에서 동적 import 하므로 번들에 들어가지 않는다.
  `public/mockServiceWorker.js` 는 `vite.config.js` 의 `excludeMswWorker` 플러그인이 빌드 결과(`dist/`)에서 지운다.
- **WS 핸들러 주소는 정확히 지정한다.** 와일드카드로 넓게 잡으면 Vite HMR 소켓까지 잡힐 수 있다.
- **훅과 컴포넌트는 목업의 존재를 모른다.** 항상 진짜 API 를 부르고 MSW 가 가로챈다.
- **목업 로그인 계정:** `.env.development` 의 `VITE_MOCK_ADMIN_ID` / `VITE_MOCK_ADMIN_PW` (기본 `admin` / `cellguard-dev`). 목업 전용 평문 비교이고, 프로덕션 빌드에는 들어가지 않는다.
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
