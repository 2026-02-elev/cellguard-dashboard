import { useEffect, useState } from "react";
import { getDevices, getRuns } from "../api/cells";

const REFRESH_MS = 30000;   // 엣지가 재시작·회전하면 새 run 이 생긴다 → 열어 둔 화면도 따라간다

const ms = (s) => {
  const t = Date.parse(s ?? "");
  return Number.isFinite(t) ? t : 0;
};

/** 온라인인 장비 우선, 그다음 마지막 수신이 가장 최근인 장비. 없으면 null */
export function pickDevice(items) {
  return [...items].sort((a, b) =>
    (b.online ? 1 : 0) - (a.online ? 1 : 0) || ms(b.last_seen_at) - ms(a.last_seen_at))[0] ?? null;
}

/** 마지막 샘플(없으면 생성 시각)이 가장 최근인 run. 없으면 null */
export function pickRun(items) {
  const at = (r) => Math.max(ms(r.last_sample_at), ms(r.created_at));
  return [...items].sort((a, b) => at(b) - at(a))[0] ?? null;
}

/**
 * 화면이 볼 장비·run 을 서버에서 고른다 (GET /devices → GET /devices/{id}/runs).
 * 고정 ID 를 두지 않는다: 실제 엣지의 run_id 는 기동마다 새로 생긴다.
 * 실패해도 이미 고른 값은 유지하고, 한 번도 못 골랐으면 error 만 알린다.
 */
export function useActiveRun() {
  const [sel, setSel] = useState({ deviceId: null, runId: null, error: null });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const device = pickDevice((await getDevices()).data?.items ?? []);
        if (!device) throw new Error("등록된 장비가 없습니다");
        const run = pickRun((await getRuns(device.device_id, { limit: 50 })).data?.items ?? []);
        if (!run) throw new Error(`${device.device_id} 의 실험(run)이 없습니다`);
        if (cancelled) return;
        setSel((s) => (s.deviceId === device.device_id && s.runId === run.run_id && !s.error
          ? s : { deviceId: device.device_id, runId: run.run_id, error: null }));
      } catch (e) {
        if (!cancelled) setSel((s) => (s.runId ? s : { deviceId: null, runId: null, error: e.message }));
      }
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  return sel;
}
