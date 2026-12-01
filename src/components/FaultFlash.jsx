import { useEffect } from "react";
import { FAULT_LABELS, MODEL_LABELS, scoreText, timeText } from "../hooks/aiEvents";

// 화면 가운데 크게 뜨는 고장 알림. 시연 때 멀리서도 보이게.
//  - AI 탐지(warning): 노란색, 6초 뒤 닫힌다
//  - AI 차단·펌웨어 차단(critical): 빨간색, 12초 뒤 닫힌다 (그 뒤에도 개요 상태 배너가 "차단됨" 을 계속 보여 준다)
// 아무 곳이나 누르면 닫힌다.
export default function FaultFlash({ alert, onClose }) {
  useEffect(() => {
    if (!alert) return undefined;
    const t = setTimeout(onClose, alert.level === "critical" ? 12000 : 6000);
    return () => clearTimeout(t);
  }, [alert, onClose]);

  if (!alert) return null;
  const critical = alert.level === "critical";
  const d = alert.details ?? {};
  const cell = alert.cell ? `Cell ${alert.cell}` : "팩";
  const what = alert.kind === "trip" ? (d.reason ?? "TRIP") : (FAULT_LABELS[alert.faultType] ?? alert.faultType ?? "");
  const head = alert.kind === "cutoff" ? "AI 고장 판정 → 배터리 차단"
    : alert.kind === "trip" ? "펌웨어 보호 차단" : "AI 고장 탐지";
  const model = alert.model ? `${MODEL_LABELS[alert.model] ?? alert.model} ${alert.version ?? ""}` : null;

  return (
    <div role="alertdialog" aria-label={head} data-flash={alert.kind}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 cursor-pointer"
      onClick={onClose}>
      <div className={`w-[min(720px,92vw)] rounded-2xl shadow-2xl px-10 py-8 text-center border-8 ${
        critical ? "bg-red-600 text-white border-red-800 animate-[flash_0.6s_ease-in-out_3]" : "bg-amber-300 text-amber-950 border-amber-500"}`}>
        <div className="text-2xl font-bold tracking-wide opacity-90">{critical ? "⛔" : "⚠️"} {head}</div>
        <div className="text-6xl font-black mt-4 leading-tight">{cell}</div>
        <div className="text-4xl font-extrabold mt-2">{what}</div>
        {critical && (
          <div className="text-2xl font-bold mt-5 bg-black/20 rounded-lg py-2">충전·방전 즉시 중단 — 모든 출력 차단</div>
        )}
        <div className="text-base mt-4 opacity-90">
          {[model, d.detect_latency_s != null ? `고장 발생 후 ${d.detect_latency_s}초 만에 탐지` : null,
            scoreText(alert.scores) || null, timeText(alert.at)].filter(Boolean).join(" · ")}
        </div>
        <div className="text-xs mt-3 opacity-70">눌러서 닫기</div>
      </div>
    </div>
  );
}
