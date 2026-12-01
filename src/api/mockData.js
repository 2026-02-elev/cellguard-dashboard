// 개발용 목업 데이터 — API 명세서 v0.1 의 필드 이름·형태 그대로 (2.1 / 2.2 / 2.3).
// MSW 핸들러(src/mocks/handlers/*)만 import 한다. 앱 코드(훅·컴포넌트)는 이 파일을 모른다.
//
// 정적 배열이 아니라 "상태를 가진 시뮬레이터"다. 첫 조회 시점 기준 약 24시간 전에 run 이 시작된 것으로
// 과거 샘플을 만들고, 이후에는 syncToNow() 를 부를 때마다 1초 슬롯씩 실제 시간에 맞춰 이어 붙인다.
// 24시간치(86,400개)는 첫 조회 때 한 번에 만든다. 측정: Node 기준 약 0.55초, 힙 약 46MB (개발용 1회 비용).
// REST(과거 조회)와 WS(실시간 푸시)가 같은 mockSamples 를 보므로 두 화면의 값이 서로 맞는다.
//
// 값 규칙
// - 셀 전압 1.40~1.65 V (2.7 V 슈퍼커패시터 4직렬, 셀당 운용 상한 1.6~1.7 V). 리튬 값(3.x V) 금지.
// - 전류: INA219 실측(계약 D). 충전 +0.42 A 안팎, 방전 -0.35 A 안팎(목업 부호 — 실제 부호는 엣지 설정),
//   차단 중 0 A. 17초마다 1초는 INA219 응답 없음(null + "I2C_ERROR")으로 "--" 표시를 검증한다.
// - 결측 슬롯: record_status = "MISSING_TELEMETRY", 전압·온도·전류 필드 자체를 넣지 않는다 (0 금지).
//   무작위 0.4% + 120초마다 1슬롯(t_sim_s % 120 === 75). 53초마다 2초간 셀 2 온도만 null.
// - 온도 25~28 °C. 셀 3 은 HEAT 고장 주입 구간에서 40 °C 를 넘었다가 내려온다.
//   HEAT 는 2회: 첫 조회 약 12시간 전, 약 20분 전 (1h·6h·24h 창 모두에 최소 1회 들어간다).
// - run 시작 시각을 10분(충방전 1주기) 경계에 맞춘다. 그래서 resolution=5m 묶음이 반주기와 정확히 겹쳐
//   24h 그래프에서 톱니가 평균으로 상쇄되고, 셀 3 의 HEAT 전압 하락만 드러난다.
// - voltage_quality 는 기본 "VALID". 60초마다 3초씩 VALID 가 아닌 값을 넣어 품질 표시를 검증한다.
// - 화면에 쓰지 않는 필드(cumulative_tap_voltage_v, nano_adc_*, heater_pwm_command, nano_* 카운터,
//   transport.*)는 생략했다. 필요해지면 v0.1 이름 그대로 추가한다.
//
// [v0.1 미정의 — 팀 확인 필요] 아래 값은 v0.1 에 정의가 없어 임시로 정했다. README 의 목록과 같이 관리한다.
// - temperature_quality enum: "VALID" / "MISSING" 만 쓴다 (SATURATED 등 다른 값은 만들지 않음).
// - controller_state 값: "DISCHARGING" / "CHARGING" / "TRIPPED".
// - trip_reason 문자열: "OVER_TEMPERATURE".

export const DEVICE_ID = "cellguard-001";
export const PACK_ID = "pack-01";
export const RUN_ID = "run-20261118-001";
export const SCENARIO_ID = "scn-esr-cell3-010";

const HISTORY_S = 24 * 3600;   // 첫 조회 시점 기준 run 시작 24시간 전 (셀 상태 창 24h 창을 채운다)
const CYCLE_S = 300;           // 방전 300 s ↔ 충전 300 s 반복
const HEAT_DURATION_S = 610;   // HEAT 요청 → 해제 (기존 590 → 1200 과 같은 길이)
// 셀 3 HEAT 고장 주입: "첫 조회 몇 초 전에 요청" 으로 정한다. 시작 시각을 맞추면서 생기는 0~10분 여유와 무관하게
// 화면에서 보이는 위치가 같다. 1800-590 = 1210 은 기존(30분 과거, t=590) 과 같은 상대 위치.
const HEAT_REQUEST_BEFORE_S = [12 * 3600, 1800 - 590];
const BAD_VOLTAGE_QUALITY = ["ADC_SATURATED", "TAP_INVERSION", "AREF_INVALID", "OTHER_ERROR"];

/** 2.3 Device */
export const mockDevice = {
  device_id: DEVICE_ID,
  hardware_revision: "PCB1-RevB",
  firmware_version: "0.4.2",
  active_model_version: "v1.2.0",
  metadata: {},
  created_at: "2026-11-01T00:00:00.000Z",
};

/** 2.3 Pack */
export const mockPack = {
  pack_id: PACK_ID,
  cell_count: 4,
  metadata: {},
  created_at: "2026-11-01T00:00:00.000Z",
};

/** 2.1 TelemetrySample[] — syncToNow() 가 채운다. 직접 push 하지 말 것 */
export const mockSamples = [];
/** 2.2 FaultEvent[] — 시뮬레이터가 상태 변화에 맞춰 채운다 */
export const mockEvents = [];

// cell3DegradeLeadS: 첫 조회 몇 초 전에 열화가 시작됐다고 칠지. 기본 60. 크게 잡으면 이미 진행된 상태에서 시작한다
const options = { cell3Degrading: false, cell3DegradeLeadS: 60 };
let sim = null;

/** 시뮬레이션 옵션. 첫 syncToNow() 전에만 바꿀 수 있다 (src/mocks/scenarios.js 가 부른다) */
export function configureSimulation(next) {
  if (sim) throw new Error("configureSimulation() must be called before the first syncToNow()");
  Object.assign(options, next);
}

/** 현재 시각까지 1초 슬롯을 채우고 mockSamples 를 돌려준다 */
export function syncToNow(now = Date.now()) {
  if (!sim) {
    const periodMs = 2 * CYCLE_S * 1000;
    const startMs = Math.floor((now - HISTORY_S * 1000) / periodMs) * periodMs;   // 충방전 주기 경계
    const historyS = Math.floor((Math.floor(now / 1000) * 1000 - startMs) / 1000);
    sim = createSimulator(startMs, historyS, options);
  }
  while (sim.nextAtMs() <= now) mockSamples.push(sim.step());
  return mockSamples;
}

/** 2.3 Run — first/last_sample_at 은 현재 샘플 기준으로 계산 */
export function getMockRun() {
  const samples = syncToNow();
  return {
    run_id: RUN_ID,
    device_id: DEVICE_ID,
    pack_id: PACK_ID,
    scenario_id: SCENARIO_ID,
    source_group: "mixed",          // 정상 구간 + 고장 주입 구간이 섞인 실측 run
    status: "OPEN",
    first_sample_at: samples[0]?.timestamp_utc ?? null,
    last_sample_at: samples[samples.length - 1]?.timestamp_utc ?? null,
    created_at: new Date(Date.parse(samples[0].timestamp_utc) - 5000).toISOString(),
    metadata: {},
  };
}

const iso = (ms) => new Date(ms).toISOString();
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// 재현 가능한 의사난수 (새로고침해도 같은 모양의 과거 데이터)
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createSimulator(startMs, historyS, { cell3Degrading, cell3DegradeLeadS }) {
  const rng = mulberry32(20261118);
  const noise = (amp) => (rng() * 2 - 1) * amp;
  const cellOffsetV = [0.004, -0.003, 0.0, 0.002];
  const temps = [26.2, 26.0, 26.4, 26.1];
  const degradeFromT = historyS - cell3DegradeLeadS;   // cell3-degrading: 첫 조회 cell3DegradeLeadS 초 전부터 열화 시작
  const heats = HEAT_REQUEST_BEFORE_S.map((before) => {
    const request = historyS - before;
    return { request, release: request + HEAT_DURATION_S };
  });
  let t = 0;
  let eventSeq = 100;
  let observable = false;
  let tripped = false;

  const emit = (atMs, event_type, fault_type, cell_id, extra = {}) => {
    mockEvents.push({
      event_id: `evt-${String(++eventSeq).padStart(6, "0")}`,
      run_id: RUN_ID,
      occurred_at: iso(atMs),
      event_type,
      fault_type,
      cell_id,
      payload: { schema_version: "fault_event_v1", device_id: DEVICE_ID, ...extra },
    });
  };

  emit(startMs - 2000, "BOOT", "NONE", null);   // BOOT 은 첫 샘플보다 먼저 온다 (2.2)

  function step() {
    const atMs = startMs + t * 1000;
    const heat = heats.find((h) => t >= h.request && t < h.release + 900);   // 진행 중 또는 식는 중인 HEAT
    const heating = heat != null && t >= heat.request + 2 && t < heat.release;
    const cooling = heat != null && t >= heat.release;
    const degrading = cell3Degrading && t >= degradeFromT;

    // ── 고장 주입 이벤트 (REQUESTED → COMMANDED → APPLIED → OBSERVABLE → RELEASED)
    if (heat && t === heat.request) emit(atMs, "REQUESTED", "HEAT", 3, { heater_pwm: 180 });
    if (heat && t === heat.request + 1) emit(atMs, "COMMANDED", "HEAT", 3);
    if (heat && t === heat.request + 2) emit(atMs, "APPLIED", "HEAT", 3);
    if (heat && t === heat.release) { emit(atMs, "RELEASED", "HEAT", 3); observable = false; }
    if (cell3Degrading && t === degradeFromT) emit(atMs, "APPLIED", "ESR", 3);

    // ── 온도: 목표값을 1차 지연으로 따라간다 (상태를 가진 값)
    for (let i = 0; i < 4; i++) {
      let target = 26.4 + 1.0 * Math.sin((2 * Math.PI * t) / 1500 + i);   // 25.4~27.4
      let rate = 0.02;
      if (i === 2 && heating) { target = 43.5; rate = 0.006; }
      if (i === 2 && cooling) rate = 0.006;
      // 열화는 HEAT 회복(느린 냉각 0.006)보다 우선한다. 겹치면 회복 속도에 묶여 TRIPPED 가 수 분 늦어졌다
      if (i === 2 && degrading) { target = Math.min(27 + 0.2 * (t - degradeFromT), 55); rate = 0.02; }
      temps[i] += (target - temps[i]) * rate + noise(0.03);
    }
    if (heating && !observable && temps[2] > 35) {
      observable = true;
      emit(atMs, "OBSERVABLE", "HEAT", 3, { cell_temperature_c: round(temps[2], 1) });
    }
    if (degrading && !tripped && temps[2] >= 50) {
      tripped = true;
      emit(atMs, "TRIPPED", "HEAT", null, { trip_reason: "OVER_TEMPERATURE" });
    }

    // ── 부하 조건과 전압
    const discharging = Math.floor(t / CYCLE_S) % 2 === 0;
    const within = (t % CYCLE_S) / CYCLE_S;
    const baseV = discharging ? 1.63 - 0.17 * within : 1.46 + 0.17 * within;
    const voltages = cellOffsetV.map((off, i) => {
      let v = baseV + off + noise(0.002);
      if (i === 2 && heating) v -= 0.01;
      if (i === 2 && degrading) v -= Math.min(0.08, 0.0006 * (t - degradeFromT));
      return round(clamp(v, 1.4, 1.65), 3);
    });

    // rng 소비 순서를 고정하려고 분기 전에 뽑는다
    const missingRoll = rng();
    const latencyMs = 40 + Math.floor(rng() * 60);

    const common = {
      run_id: RUN_ID,
      device_id: DEVICE_ID,
      pack_id: PACK_ID,
      timestamp_utc: iso(atMs),
      received_at: iso(atMs + latencyMs),
      t_sim_s: t,
      source: heating || degrading ? "measured_fault_injection" : "measured_normal",
      scenario_id: SCENARIO_ID,
    };
    t += 1;

    // 결측 슬롯 — 측정값 필드는 아예 넣지 않고 품질 필드만 (4.3 주의).
    // 무작위(0.4%) + 화면 검증용으로 120초마다 1슬롯은 확정적으로 결측.
    if (missingRoll < 0.004 || (t - 1) % 120 === 75) {
      return {
        ...common,
        record_status: "MISSING_TELEMETRY",
        current_quality: "MISSING",
        voltage_quality: "MISSING",
      };
    }

    const sec = (t - 1) % 60;
    const voltageQuality = sec >= 30 && sec < 33
      ? BAD_VOLTAGE_QUALITY[Math.floor((t - 1) / 60) % BAD_VOLTAGE_QUALITY.length]
      : "VALID";

    // 53초마다 2초간 셀 2 온도 센서 결측 → 해당 원소만 null
    const tempMissing = (t - 1) % 53 === 20 || (t - 1) % 53 === 21;
    const cellTemps = temps.map((v, i) => (i === 1 && tempMissing ? null : round(v, 1)));
    // [v0.1 미정의 — 팀 확인 필요] temperature_quality enum. 임시로 VALID / MISSING 만 쓴다.
    const tempQuality = cellTemps.map((v) => (v == null ? "MISSING" : "VALID"));

    return {
      ...common,
      record_status: "OK",
      cell_voltage_v: voltages,
      cell_temperature_c: cellTemps,
      temperature_quality: tempQuality,
      pack_current_a: (t - 1) % 17 === 9 ? null : round(tripped ? 0 : discharging ? -0.35 + 0.01 * Math.sin(t) : 0.42 + 0.01 * Math.sin(t), 3),
      current_quality: (t - 1) % 17 === 9 ? "I2C_ERROR" : "VALID",
      // 계약 C: 엣지가 쓰는 모델 버전(게이트웨이 이름·버전)
      model_ver: { residual: "residual-v5", fault_classifier: "fault_classifier-v3", load_classifier: "load_classifier-v2" },
      voltage_quality: voltageQuality,
      charge_commanded: !tripped && !discharging,
      discharge_commanded: !tripped && discharging,
      pack_relay_commanded: !tripped,
      // [v0.1 미정의 — 팀 확인 필요] Nano 상태기계 상태 이름과 trip_reason 문자열. 임시값이다.
      controller_state: tripped ? "TRIPPED" : discharging ? "DISCHARGING" : "CHARGING",
      trip_reason: tripped ? "OVER_TEMPERATURE" : null,
      esr_command_mask: degrading ? 0b0100 : 0,   // 비트 2 = 셀 3
      leak_command_mask: 0,
    };
  }

  return { step, nextAtMs: () => startMs + t * 1000 };
}
