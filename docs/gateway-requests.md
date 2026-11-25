# API Gateway 요청 목록 (웹 대시보드 → Gateway 담당)

- 기준: **CellGuard API 명세서 v0.1** (`docs/CellGuard_API_명세서_v0.1.docx`)
- 대상: `2026-02-elev/api-gateway` **`origin/develop`**
  - 1차 확인 `48360f6` (PR #9) — REST 전체
  - 2차 확인 `18ec16a` (PR #10, WebSocket) — WS. 최신 `9762059` (PR #11) 은 AI 결과 스키마만 바뀌어 WS·REST 결과는 같다
- 확인 방법: compose(PostgreSQL·InfluxDB·Mosquitto) + `scripts/mockHardware_v2.js` 로 데이터를 넣고, 대시보드와 WS 클라이언트로 실제로 호출함 (2026-11-25)
- 대시보드는 지금 **REST + WS(ws 모드), 로그인 우회**로 붙어 있다 (README "실행 모드"). 로그인은 미구현으로 팀 결정(2026-11-25).

구분: **[버그]** 의도와 다르게 동작 · **[위반]** v0.1 에 정해져 있는데 다르게 구현됨 · **[미구현]** v0.1 에 있는데 없음 · **[결정]** v0.1 에 비어 있어서 함께 정해야 함 · **[운영]** 실행·배포 문제

| # | 구분 | 항목 | 우선순위 | 상태 |
|---|---|---|---|---|
| 1 | ~~미구현~~ | WebSocket `/api/v1/ws` | — | **구현됨 (PR #10). 이벤트 푸시 버그 1건 남음 → #13** |
| 13 | 버그 | fault event 가 WS 로 전달되지 않음 (`'events'` vs `'event'`) | 높음 | 남음 |
| 2 | 미구현·결정 | WS 인증·인증 실패 close code, 구독 ack (로그인 `/auth/*` 는 미구현으로 팀 결정 — 제외) | 중간 | 남음 |
| 3 | 결정 | `trip_reason` 정상값, `controller_state` 값 목록 | 높음 | 남음 |
| 4 | 결정 | `telemetry/latest` 응답 형태 | 중간 | 남음 |
| 5 | 결정·위반 | 집계 버킷 시각·MISSING 판정·`temperature_quality` | 중간 | 남음 |
| 6 | 위반 | 오류 형식 통일 (6장) | 중간 | 남음 |
| 7 | 위반 | 시각 형식 통일 (1.4) — REST·WS `timestamp_utc` 표기 차이 포함 | 중간 | 남음 |
| 8 | 위반 | `runs.source_group` 이 null | 낮음 | 남음 |
| 9 | 운영 | `develop` → `main` 병합 (main 은 아직 `43e1be6`) | 높음 | 남음 |
| 10 | 운영 | README 가 예전 문서 | 중간 | 남음 |
| 11 | 운영 | `.env` 없으면 즉시 종료 | 중간 | 남음 |
| 12 | 운영 | `mockHardware_v2.js` 전압이 리튬 범위 | 중간 | 남음 |
| 14 | 운영 | `docs/websocket-spec.md` 가 빈 파일 | 낮음 | 남음 |
| 15 | 운영 | PR #11 의 DB 스키마 SQL 변경 → 볼륨 초기화 필요 가능 | 중간 | 남음 |

---

## 1. [미구현] WebSocket `/api/v1/ws` (v0.1 5장)

**상태: 구현됨 (PR #10, `18ec16a`). 이벤트 푸시 버그 1건 남음 → #13.** 대시보드는 2026-11-25 부터 ws 모드로 붙는다.

실측 결과 (2026-11-25, 실행 중인 Gateway 에 직접 접속):

| 항목 | 결과 |
|---|---|
| 프로토콜 | 원시 WebSocket (`ws@^8.23.0`). JSON 텍스트 프레임, 바이너리는 `INVALID_MESSAGE` ✅ |
| 경로 | `/api/v1/ws` (`/ws`, `/api/ws` 는 거부) ✅ |
| subscribe | 대시보드와 같은 `{action:"subscribe", topics:["telemetry"], filter:{device_id, run_id}}` 로 20초간 `telemetry` 21건, 간격 993–1041 ms ✅. 다른 `run_id` 필터는 0건 ✅ |
| 푸시 | `{type:"telemetry", ts, data}`, `data` 는 MQTT 원본 샘플 전체 ✅ |
| ping / 오류 | `pong`, `INVALID_ACTION` / `INVALID_JSON` / `INVALID_TOPIC` / `INVALID_FILTER` ✅ |
| close code | 51번째 접속에 `1013`. 30초 heartbeat 로 죽은 연결 정리. 인증 실패 코드는 없음 → #2 |
| 남은 것 | fault event 미전달(#13), `timestamp_utc` 표기 차이(#7), WS 인증·close code·ack(#2), 명세 문서(#14) |

아래는 처음 요청한 형식이다. 구현이 이 형식과 같다 — **바꾸지 말 것.**
  - **원시 WebSocket + JSON 텍스트 프레임.** Socket.IO·STOMP/SockJS 는 쓰지 않는다 (클라이언트·목업을 다시 짜야 함).
  - 클라이언트 → 서버
    ```json
    { "action": "subscribe", "topics": ["telemetry"], "filter": { "device_id": "cellguard-001", "run_id": "run-20261118-001" } }
    { "action": "unsubscribe", "topics": ["telemetry"] }
    { "action": "ping" }
    ```
  - 서버 → 클라이언트
    ```json
    { "type": "telemetry", "ts": "2026-11-18T04:31:12.480Z", "data": { "...": "TelemetrySample (2.1)" } }
    { "type": "event",     "ts": "...", "data": { "...": "FaultEvent (2.2)" } }
    { "type": "pong",      "ts": "..." }
    { "type": "error", "code": "INVALID_ACTION", "message": "..." }
    ```
  - `data` 의 샘플은 REST `GET /runs/{id}/telemetry` 의 raw 항목과 **같은 필드 이름·같은 `timestamp_utc` 값**이어야 한다. 대시보드는 `timestamp_utc` 를 키로 REST 와 WS 를 병합한다(같은 샘플이 두 번 그려지지 않게). 값은 같지만 **표기가 다르다** → #7.

## 2. [미구현·결정] WS 인증·인증 실패 close code, 구독 ack

> 이력: 2026-11-25 **로그인(`/auth/*`)은 미구현으로 팀 결정.** 요청 목록에서 뺐다. 대시보드에는 목업·개발용 구현만 남아 있다.

### 2-1. [미구현] WS 인증과 인증 실패 close code (v0.1 5장 "인증", 8장 #9)

- 현재: WS 연결에 인증이 없다. close code 는 `1013`(접속 수 초과)만 있다.
- 제안: 브라우저 WebSocket 은 헤더를 붙일 수 없으므로 `?token=<단기 토큰>` (v0.1 8장 #9 제안).
  인증 실패는 **전용 close code**(예: `4401`, 또는 `1008` Policy Violation)로 닫아 달라.
  대시보드는 그 코드를 받으면 재연결을 멈추고 오류를 표시한다. 다른 코드(네트워크 끊김 등)는 지수 백오프로 재연결한다 — 둘을 구분할 수 있어야 한다.
- 로그인이 미구현이므로 토큰을 어디서 발급할지(고정 토큰·설정값 등)도 함께 정해야 한다. 인증 없이 가기로 하면 이 항목은 close code 정의만 남는다.

### 2-2. [결정] 구독 ack 여부

- 현재: subscribe 가 성공해도 응답이 없다 (실패만 `error`). 대시보드 목업도 보내지 않는다.
- v0.1 5.2 에 구독 확인 메시지가 없다. 대시보드는 ack 없이도 동작한다(첫 `telemetry` 가 오면 된다).
- 결정만 하면 된다. 보낸다면 제안: `{ "type": "subscribed", "topics": ["telemetry"], "filter": { … } }`. 장비가 멈춰 데이터가 없을 때 "구독은 됐는데 데이터가 없음" 과 "구독이 안 됨" 을 구분할 수 있다는 이점이 있다.

## 3. [결정] `trip_reason` 정상값과 `controller_state` 값 목록 (v0.1 2.1)

- 현재(mockHardware_v2 → Gateway): 정상 샘플이 `"trip_reason": "NONE"`, `"controller_state": "NORMAL"`.
- v0.1 2.1 은 `trip_reason` 을 `string|null` 로만, `controller_state` 를 "Nano 상태기계 상태" string 으로만 정했다.
- 영향: 대시보드가 `"NONE"` 을 트립 원인으로 읽어 **정상인데 TRIPPED 배너가 뜨는 오탐**이 있었다. 대시보드는 `null`·`""`·`"NONE"` 을 모두 정상으로, `controller_state` 가 `NORMAL`(및 목업의 `CHARGING`/`DISCHARGING`)이면 정상으로 보도록 고쳤다 (`src/hooks/cellStatus.js` `tripInfo`).
- 요청: 엣지·펌웨어 담당과 함께 아래를 확정해 v0.1 에 enum 으로 적는다.
  - 트립이 아닐 때 `trip_reason` 은 `null` 인가 `"NONE"` 인가 (하나로)
  - `controller_state` 값 목록 (예: `NORMAL`, `CHARGING`, `DISCHARGING`, `TRIPPED`, …) — 트립 상태 이름 포함
  - `trip_reason` 값 목록 (예: `OVER_TEMPERATURE`, `OVER_VOLTAGE`, …)
- 참고: mockHardware_v2 는 TRIPPED **이벤트**를 보내면서 샘플은 계속 `NORMAL`/`"NONE"` 이다. 실제 장비에서도 이벤트와 샘플 상태가 따로 노는지 확인 필요.

## 4. [결정] `GET /runs/{id}/telemetry/latest` 응답 형태 (v0.1 4.3)

- 현재: `{ "run_id": "...", "item": { …샘플 } }` (샘플이 없으면 `item: null`)
- v0.1: "해당 run 의 마지막 샘플 1건" 이라고만 하고 예시가 없다. 대시보드 목업은 샘플을 바로 준다.
- 대시보드는 **두 형태를 모두 받도록** 고쳤다 (`src/api/cells.js` `unwrapLatest` — `item` 키가 있으면 `item`).
- 요청: 하나로 확정해 v0.1 에 예시를 추가. 대시보드 쪽 제안은 **현재 Gateway 형태(`{run_id, item}`) 유지** — 샘플이 없을 때를 `item: null` 로 구분할 수 있어서 더 낫다. 확정되면 목업을 그 형태로 맞춘다.

## 5. [결정·위반] 집계(`resolution` ≠ raw) 응답 (v0.1 4.3)

실측 (`resolution=10s`):
```json
{ "timestamp_utc": "2026-11-25T07:23:10Z", "record_status": "OK",
  "cell_voltage_v": [3.823, 3.851, 3.884, 3.916], "temperature_quality": [null, null, null, null], ... }
```
- **버킷 시각 [결정]:** InfluxDB `aggregateWindow` 기본값이라 **구간 끝** 시각이 붙는다 (07:23:00–07:23:10 → `07:23:10Z`). 대시보드 목업은 **구간 시작**. 어느 쪽인지 정해야 그래프 x축이 맞는다. 대시보드 제안: **시작** (`aggregateWindow(..., timeSrc: "_start")`) — raw 샘플 시각과 같은 방향.
- **버킷 MISSING 판정 [결정]:** 현재는 구간의 **마지막 샘플**의 `record_status` (`fn: last`). 그래서 10초 중 마지막 1초만 결측이어도 버킷 전체가 결측이 되고 전압·온도가 사라진다. 대시보드 제안: **구간에 OK 샘플이 하나라도 있으면 OK**, 없을 때만 `MISSING_TELEMETRY`.
- **`temperature_quality` 가 항상 `[null×4]` [위반에 가까움]:** 집계 쿼리가 `cellN_temperature_quality` 를 고르지 않아서 생긴다. `voltage_quality` 처럼 집계 규칙을 정해 채워 달라. 대시보드 제안: 구간 과반이 `VALID` 면 `VALID`, 아니면 가장 많이 나온 비정상 값 (목업 README #6 과 같은 규칙).
- 참고: 집계 응답에는 `controller_state`·`trip_reason`·`charge_commanded` 가 없다. 대시보드는 TRIPPED 를 `latest` 로 보므로 지금은 문제없음.

## 6. [위반] 오류 형식 통일 (v0.1 6장 `{ "error": { "code", "message", "detail" } }`)

웹 라우트(`src/routes/web/*`)는 잘 지키고 있다. 아래만 다르다.
| 상황 | 현재 | 요청 |
|---|---|---|
| 정의되지 않은 경로 | HTML `<pre>Cannot GET /api/v1/…</pre>` (404) | `404 NOT_FOUND` JSON — 마지막에 catch-all 핸들러 |
| JSON 본문 파싱 실패 | HTML `SyntaxError: …` (400) | `400 VALIDATION_ERROR` JSON — Express 오류 핸들러 |
| 토큰 인증 (`src/middleware/tokenAuth.js`) | `{ "error": "Bearer 토큰이 필요합니다." }` (문자열) | `401 UNAUTHORIZED` / 설정 누락 `503` 을 6장 형식으로 |
| 기타 예상 못 한 예외 | Express 기본 HTML 500 | `500 INTERNAL_ERROR` JSON |

## 7. [위반] 시각 형식 통일 (v0.1 1.4 "UTC ISO 8601 밀리초")

| 위치 | 현재 | 요청 |
|---|---|---|
| 집계 버킷 `timestamp_utc` | `2026-11-25T07:23:10Z` (ms 없음) | `2026-11-25T07:23:10.000Z` |
| `GET /devices/{id}/health` 의 `latest_health_report.started_at` 등 (`jsonb_build_object`) | `2026-11-25T07:23:02.28+00:00` | `2026-11-25T07:23:02.280Z` |
| **REST raw 샘플 `timestamp_utc`** (InfluxDB `_time` 그대로) | `2026-11-25T08:29:22.93Z` (끝의 0 이 잘려 ms 2자리) | `2026-11-25T08:29:22.930Z` |
| WS `telemetry` 의 `data.timestamp_utc` (MQTT 원본 그대로) | `2026-11-25T08:29:22.930Z` ✅ | — |

**REST 와 WS 가 같은 샘플을 다른 문자열로 준다.** v0.1 1.4 는 ms 3자리가 기준이므로 **REST 쪽을 맞춰야 한다**
(InfluxDB 행을 응답으로 바꿀 때 `new Date(row._time).toISOString()` 으로 정규화하면 된다. 집계 버킷도 같은 방법으로 해결된다).
실측: 같은 20초 구간에서 WS 21건 중 문자열이 그대로 일치한 것은 19건 — 나머지는 끝자리 0 이 잘린 샘플이다.

대시보드는 `Date.parse` 로 ms 값을 비교하므로(`mergeSeries`) 지금 깨지지는 않는다. 하지만 다른 클라이언트(MLOps 등)가 문자열로 비교하거나 키로 쓰면
같은 샘플이 두 개로 보인다. `latest_deployment.deployed_at` 도 `jsonb_build_object` 방식이라 같이 확인.

## 8. [위반] `runs.source_group` 이 null 로 생성됨 (v0.1 2.3)

- 실측: `GET /runs/run-20261118-001` → `"source_group": null`. v0.1 2.3 은 `synthetic | measured | mixed` enum.
- run 자동 생성(v0.1 3.2 단계 4, 8장 #7) 때 값을 정하는 규칙이 필요하다. 예: 첫 샘플 `source` 가 `synthetic` 이면 `synthetic`, `measured_*` 면 `measured`, 이후 다른 계열이 섞이면 `mixed`.

## 9. [운영] `develop` → `main` 병합 시점

- `main` 은 아직 **`43e1be6`** (2026-11-18, `/health` 만 있는 초기 상태)이다. `.github/workflows/deploy.yml` 은 **`main` push 때 OCI 에 배포**하므로,
  지금 OCI 에 떠 있는 Gateway 에는 조회 API(PR #9)·WebSocket(PR #10)·AI 결과(PR #11)가 **모두 반영되지 않았다.** (2026-11-25 `git fetch` 기준)
- 요청: 병합 시점과 OCI 주소(대시보드 Base URL, v0.1 8장 #1)를 알려 달라. 병합 때 DB 쪽은 #15 참고.

## 10. [운영] README 가 예전 "MQTT 스타터" 문서

- 지금 README 는 "기존 api-gateway 에 합쳐 쓰는 예제" 문서라 실제 실행 절차와 맞지 않는다.
- 실제로 필요했던 절차: `.env.example` → `.env` 복사 후 값 채우기 → `docker compose up -d` (PG 5433·Influx 8086·Mosquitto 1883) → `npm ci` → `node server.js` (포트 3000 고정) → 데이터는 `node scripts/mockHardware_v2.js`.
- `package.json` 에 `start` 스크립트가 없다. `npm start` 추가 권장.

## 11. [운영] `.env` 없으면 즉시 종료

- `src/db/influx.js` 가 모듈을 불러오는 시점에 `throw new Error('InfluxDB 환경변수가 설정되지 않았습니다.')` → 서버 전체가 뜨지 않는다 (`/health` 도 없음).
- 반면 `.env` 가 있고 DB 가 없으면 서버는 뜨고 조회는 `503 UPSTREAM_UNAVAILABLE` 로 정상 응답한다. 이 동작이 더 좋다.
- 요청: 환경변수 누락은 시작 시 경고 + 해당 기능만 503 으로. 또는 README 에 `.env` 필수를 명시.

## 12. [운영] `mockHardware_v2.js` 전압이 리튬 범위

- 현재 셀 전압 3.6–4.1 V, 셀마다 무작위로 크게 흔들린다. CellGuard 팩은 **2.7 V 슈퍼커패시터 4직렬**이라 셀당 1.40–1.65 V 가 맞다.
- 영향: 대시보드의 셀 간 상대 비교(다른 셀 평균 대비 −0.05 V 경고 / −0.10 V 이상)가 정상 데이터에서도 계속 걸린다 (실측: "다른 셀보다 0.215V 낮음"). 임계값은 슈퍼커패시터 기준이 맞고, 테스트 데이터를 고쳐야 한다.
- 요청: 셀 전압 1.40–1.65 V, 셀 간 편차 수 mV 수준, 온도 25–28 °C 로. 대시보드 목업(`src/api/mockData.js` 상단 "값 규칙")을 참고해도 된다.

## 13. [버그] fault event 가 WebSocket 으로 전달되지 않는다

- 위치: `src/mqtt/mqttClient.js` 의 `broadcast('events', data)` ↔ `src/websocket/wsServer.js` 의 `TYPE_TO_TOPIC`.
  `TYPE_TO_TOPIC` 의 키는 **메시지 type** 인 `'event'` 인데(값이 구독 topic `'events'`), 호출은 `'events'` 로 한다.
  `broadcast` 는 `TYPE_TO_TOPIC['events']` 가 없어서 아무에게도 보내지 않고 return 한다. 오류 로그도 남지 않는다.
- 수정: **한 줄** — `broadcast('events', data)` → `broadcast('event', data)`. (`ai_prediction`·`ai_result`·`ota_status`·`device_status` 호출은 키와 맞다)
- 영향: 클라이언트가 `topics: ["events"]` 로 구독해도 이벤트가 오지 않는다. v0.1 5.2 `{ "type": "event", … }`.
  대시보드는 지금 WS 로 이벤트를 받지 않아 당장은 문제없지만, **고장 이벤트 타임라인(REQUESTED→…→RELEASED, TRIPPED 강조)을 실시간으로 만들 때 필요하다.**
- 재현 (운영 DB 는 건드리지 않음): `wsServer.js` 만 따로 띄운다 — `http.createServer()` + `initWebSocket(server)`, 클라이언트가 `{action:"subscribe", topics:["events"]}` 구독 후
  - `broadcast('events', {…})` → **0건**
  - `broadcast('event', {…})` → **1건** `{"type":"event","ts":…,"data":{…}}`
- 참고: 실행 중인 Gateway 로는 재현하기 어렵다. `mockHardware_v2.js` 는 시작 후 약 45초 동안만 이벤트를 보내서, 그 뒤에 붙으면 보낼 이벤트 자체가 없다.

## 14. [운영] `docs/websocket-spec.md` 가 빈 파일

- WS 는 구현됐지만(PR #10) 문서는 여전히 0바이트다. `docs/api-spec.md` 도 비어 있다.
- 요청: 최소한 topics 목록(`telemetry`, `events`, `ai`, `device_status`, `ota`), type ↔ topic 대응, filter 키, 오류 코드, close code(`1013`), heartbeat(30초)를 적어 달라.
  v0.1 5장과 다른 점(추가된 `INVALID_*` 코드, `device_status` 는 상태가 바뀔 때만 보냄 등)이 있으면 그것도.

## 15. [운영] PR #11 이 DB 스키마 SQL 을 바꾼다

- `docker/postgres/init/cellguard_schema.sql` 에 인덱스 2개 추가 (`ai_results_device_kind_idx`, `ai_results_run_kind_idx` — `payload->'results'->>'kind'` 기준).
- PostgreSQL 공식 이미지는 `docker-entrypoint-initdb.d` 를 **볼륨이 비어 있을 때만** 실행한다. 이미 만들어진 볼륨(로컬, OCI)에는 이 인덱스가 생기지 않는다.
- 이번 변경은 `CREATE INDEX IF NOT EXISTS` 뿐이라 **볼륨을 지울 필요는 없고** 해당 SQL 을 한 번 직접 실행하면 된다(없어도 기능은 같고 조회 속도만 차이).
  다만 앞으로 컬럼·제약이 바뀌는 변경이 오면 볼륨 초기화(데이터 삭제) 또는 마이그레이션이 필요하다.
- 요청: `main` 반영(#9) 때 OCI DB 에 어떻게 적용할지 정해 달라. 스키마 변경마다 마이그레이션 SQL 을 따로 두는 방식을 권한다.
