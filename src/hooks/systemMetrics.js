// GET /system/metrics 응답 → 화면용 값. (계약 G — 정확한 필드 이름이 정해지기 전이라 비슷한 이름을 모두 받는다)
// 기대 형태 (Gateway 가 맞춰 주면 가장 좋다):
// {
//   collected_at,
//   host:    { loadavg: [1m, 5m, 15m], cpus, memory: { total_bytes, available_bytes },
//              disk: { path: "/", total_bytes, available_bytes, used_pct }, uptime_s },
//   process: { rss_bytes, heap_used_bytes, uptime_s },
//   services: { postgres: { ok, latency_ms?, error? }, influx: {…}, mqtt: { ok | connected }, mlops: { ok, status? } }
// }

const num = (...vals) => {
  for (const v of vals) {
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    if (Number.isFinite(n)) return n;
  }
  return null;
};

const OK_WORDS = ["ok", "up", "connected", "healthy"];

function serviceState(v) {
  if (v == null) return { ok: null };
  if (typeof v === "boolean") return { ok: v };
  if (typeof v === "string") return { ok: OK_WORDS.includes(v.toLowerCase()), status: v };
  const ok = v.ok ?? v.connected ?? v.healthy ?? v.up
    ?? (typeof v.status === "string" ? OK_WORDS.includes(v.status.toLowerCase()) : null);
  return {
    ok: ok == null ? null : Boolean(ok),
    status: typeof v.status === "string" ? v.status : null,
    latencyMs: num(v.latency_ms, v.latencyMs, v.rtt_ms),
    error: v.error ?? v.message ?? null,
  };
}

export function normalizeMetrics(raw) {
  if (!raw || typeof raw !== "object") return null;
  const host = raw.host ?? raw.system ?? raw;
  const cpu = host.cpu ?? {};
  const load = host.loadavg ?? cpu.loadavg ?? host.load ?? cpu.load ?? null;
  const loadArr = Array.isArray(load) ? load
    : load && typeof load === "object" ? [load["1m"] ?? load.m1, load["5m"] ?? load.m5, load["15m"] ?? load.m15] : [];
  const cores = num(host.cpus, host.cores, cpu.cores, cpu.count, host.cpu_count);

  const mem = host.memory ?? host.mem ?? {};
  const memTotal = num(mem.total_bytes, mem.total, host.memory_total_bytes);
  const memAvail = num(mem.available_bytes, mem.available, mem.free_bytes, mem.free, host.memory_available_bytes);

  const diskRaw = host.disk ?? raw.disk ?? {};
  const disk = Array.isArray(diskRaw) ? (diskRaw.find((d) => d.path === "/" || d.mount === "/") ?? diskRaw[0] ?? {}) : diskRaw;
  const diskTotal = num(disk.total_bytes, disk.total, disk.size_bytes);
  const diskAvail = num(disk.available_bytes, disk.available, disk.free_bytes, disk.free);
  const diskPct = num(disk.used_pct, disk.used_percent, disk.usage_pct,
    diskTotal && diskAvail != null ? ((diskTotal - diskAvail) / diskTotal) * 100 : null);

  const proc = raw.process ?? raw.gateway ?? {};
  const svcRaw = raw.services ?? raw.dependencies ?? raw.deps ?? {};
  const services = Array.isArray(svcRaw)
    ? svcRaw.map((s) => ({ name: s.name, ...serviceState(s) }))
    : Object.entries(svcRaw).map(([name, v]) => ({ name, ...serviceState(v) }));

  return {
    at: raw.collected_at ?? raw.timestamp ?? raw.generated_at ?? null,
    load: loadArr.map((v) => num(v)),
    cores,
    memTotal,
    memAvail,
    memPct: memTotal && memAvail != null ? ((memTotal - memAvail) / memTotal) * 100 : num(mem.used_pct),
    diskTotal,
    diskAvail,
    diskPct,
    hostUptime: num(host.uptime_s, host.uptime),
    procRss: num(proc.rss_bytes, proc.memory?.rss_bytes, proc.rss, proc.memory?.rss, proc.memory_rss_bytes),
    procHeap: num(proc.heap_used_bytes, proc.memory?.heap_used_bytes, proc.heapUsed, proc.memory?.heapUsed),
    procUptime: num(proc.uptime_s, proc.uptime),
    services,
  };
}

export function fmtBytes(n) {
  if (!Number.isFinite(n)) return "--";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
}

export function fmtDuration(s) {
  if (!Number.isFinite(s)) return "--";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}일 ${h}시간` : h ? `${h}시간 ${m}분` : `${m}분`;
}
