// 고장 주입 이벤트(명세서 2.2 FaultEvent)를 화면용으로 묶는 순수 함수.

// 고장 주입 한 건이 거치는 단계 — 명세서 7장 "REQUESTED→COMMANDED→APPLIED→OBSERVABLE→RELEASED 순서 표시"
export const CHAIN_STEPS = ["REQUESTED", "COMMANDED", "APPLIED", "OBSERVABLE", "RELEASED"];

const ms = (s) => Date.parse(s ?? "") || 0;

/**
 * 고장 주입 이벤트(시각 오름차순)를 "주입 한 건" 단위로 묶는다.
 * (fault_type, cell_id) 가 같은 REQUESTED … RELEASED 를 한 줄로. REQUESTED 없이 시작한 단계(예: ESR APPLIED)도
 * 그 단계부터 한 건으로 본다. BOOT·TRIPPED·RESET 처럼 주입 단계가 아닌 이벤트는 따로 한 줄씩.
 */
export function groupFaultInjections(events) {
  const rows = [];
  const open = new Map();
  for (const e of [...events].sort((a, b) => ms(a.occurred_at) - ms(b.occurred_at))) {
    const key = `${e.fault_type}|${e.cell_id}`;
    const isStep = CHAIN_STEPS.includes(e.event_type) || e.event_type === "FAULT_REJECTED";
    if (!isStep || e.fault_type === "NONE") {
      rows.push({ kind: "single", at: e.occurred_at, event: e });
      continue;
    }
    let chain = e.event_type === "REQUESTED" ? null : open.get(key);
    if (!chain) {
      chain = { kind: "chain", at: e.occurred_at, fault_type: e.fault_type, cell_id: e.cell_id, steps: {} };
      rows.push(chain);
      open.set(key, chain);
    }
    chain.steps[e.event_type] ??= e.occurred_at;
    if (e.event_type === "RELEASED" || e.event_type === "FAULT_REJECTED") open.delete(key);
  }
  return rows.sort((a, b) => ms(b.at) - ms(a.at));   // 최신이 위
}
