import { useState } from "react";
import OverviewPage from "./pages/OverviewPage";
import CellDetailPage from "./pages/CellDetailPage";

// react-router 를 쓴다면 Routes 로 바꾸세요. 여기서는 의존성 없이 탭 전환.
export default function App() {
  const [tab, setTab] = useState("overview");
  // 장비·run 선택 UI(명세서 7장 장비 드롭다운 등)가 생기면 setter 를 꺼내 쓴다
  const [deviceId] = useState("cellguard-001");
  const [runId] = useState("run-20261118-001");

  return (
    <div className="min-h-screen bg-slate-100">
      <nav className="bg-white border-b border-slate-200 px-6 py-3 flex gap-4 items-center">
        <button
          onClick={() => setTab("overview")}
          className={`text-sm px-3 py-1 rounded ${
            tab === "overview" ? "bg-slate-800 text-white" : "text-slate-600"}`}
        >
          개요
        </button>
        <button
          onClick={() => setTab("cells")}
          className={`text-sm px-3 py-1 rounded ${
            tab === "cells" ? "bg-slate-800 text-white" : "text-slate-600"}`}
        >
          셀 상태
        </button>
        <span className="ml-auto text-xs text-slate-400">
          {deviceId} / {runId}
        </span>
      </nav>

      {tab === "overview" ? (
        <OverviewPage deviceId={deviceId} runId={runId} />
      ) : (
        <CellDetailPage deviceId={deviceId} runId={runId} />
      )}
    </div>
  );
}