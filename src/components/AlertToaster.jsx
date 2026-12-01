import { useEffect } from "react";
import { scoreText, timeText } from "../hooks/aiEvents";

const STYLE = {
  critical: "bg-red-600 text-white border-red-700",
  warning: "bg-amber-50 text-amber-900 border-amber-400",
};

// 화면 오른쪽 위 실시간 알림. 탐지(warning)는 15초 뒤 저절로 닫히고, 차단(critical)은 누를 때까지 남는다.
export default function AlertToaster({ toasts, onDismiss, onOpen }) {
  return (
    <div className="fixed top-4 right-4 z-50 flex flex-col gap-2 w-96 max-w-[calc(100vw-2rem)]" aria-live="assertive">
      {toasts.map((t) => (
        <Toast key={t.id} t={t} onDismiss={onDismiss} onOpen={onOpen} />
      ))}
    </div>
  );
}

function Toast({ t, onDismiss, onOpen }) {
  useEffect(() => {
    if (t.level === "critical") return undefined;
    const timer = setTimeout(() => onDismiss(t.id), 15000);
    return () => clearTimeout(timer);
  }, [t, onDismiss]);

  return (
    <div role="alert" data-alert={t.kind}
      className={`border rounded shadow-lg px-4 py-3 cursor-pointer ${STYLE[t.level] ?? STYLE.warning} ${
        t.level === "critical" ? "animate-pulse" : ""}`}
      onClick={() => { onOpen(); onDismiss(t.id); }}>
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <div className="font-bold text-sm">{t.title}</div>
          <div className="text-xs mt-1 opacity-90">{t.body}</div>
          <div className="text-xs mt-1 opacity-75">
            {timeText(t.at)}{t.scores ? ` · ${scoreText(t.scores)}` : ""}
          </div>
        </div>
        <button aria-label="닫기" className="text-lg leading-none opacity-70 hover:opacity-100"
          onClick={(e) => { e.stopPropagation(); onDismiss(t.id); }}>×</button>
      </div>
    </div>
  );
}
