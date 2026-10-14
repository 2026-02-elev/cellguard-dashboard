import { useState, useEffect, useRef } from "react";
import { getCurrentCells } from "../api/cells";

const USE_MOCK = true; // 백엔드 준비되면 false

export function useCellData(intervalMs = 2000) {
  const [cells, setCells] = useState([]);
  const [stale, setStale] = useState(false);
  const failCount = useRef(0);

  useEffect(() => {
    const tick = async () => {
      try {
        const res = await getCurrentCells();
        setCells(res.data.cells ?? res.data);
        failCount.current = 0;
        setStale(false);
      } catch {
        failCount.current += 1;
        if (failCount.current >= 3) setStale(true); // NFR-02
      }
    };
    tick();
    const timer = setInterval(tick, intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);

  return { cells, stale };
}