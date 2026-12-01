import { useEffect, useState } from "react";

/**
 * fetcher() 를 intervalMs 마다 부르는 단순 폴링. deps 가 바뀌면 처음부터 다시 부른다.
 * 실패해도 마지막으로 받은 data 는 유지하고 error 만 채운다 (한 번 끊겼다고 화면을 비우지 않는다).
 * fetcher 가 null 을 주면(필요한 ID 가 아직 없음) 부르지 않는다.
 */
export function usePolling(fetcher, deps, intervalMs = 10000) {
  const [state, setState] = useState({ data: null, error: null, loading: true });

  useEffect(() => {
    if (!fetcher) return undefined;
    let cancelled = false;
    setState({ data: null, error: null, loading: true });
    const tick = async () => {
      try {
        const res = await fetcher();
        if (!cancelled) setState({ data: res.data, error: null, loading: false });
      } catch (e) {
        if (!cancelled) setState((s) => ({ ...s, error: errorText(e), loading: false }));
      }
    };
    tick();
    const timer = setInterval(tick, intervalMs);
    return () => { cancelled = true; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, intervalMs]);

  return state;
}

/** api/client.js 가 감싼 오류(message·status·code, 6장 형식) → 화면 문구 */
export function errorText(e) {
  const msg = e?.message ?? "알 수 없는 오류";
  return e?.status ? `${msg} (${e.status} ${e.code ?? ""})`.trim() : msg;
}
