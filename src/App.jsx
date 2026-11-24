import { useEffect, useState } from "react";
import OverviewPage from "./pages/OverviewPage";
import CellDetailPage from "./pages/CellDetailPage";
import LoginPage from "./pages/LoginPage";
import { useSession } from "./auth/useSession";
import { clearSession } from "./auth/session";
import { getMe, logout } from "./api/auth";

// 로그인 전에는 대시보드(개요·셀 상태)를 아예 렌더하지 않는다 → WS·REST 폴링도 시작되지 않는다.
// 로그아웃·만료·토큰 삭제·401 이면 세션이 null 이 되어 대시보드가 언마운트되고(소켓 닫힘) 로그인 화면으로 돌아간다.
export default function App() {
  const session = useSession();
  if (!session) return <LoginPage />;
  // key: 다른 계정으로 다시 로그인하면 탭·계정 표시를 새로 시작한다
  return <Dashboard key={session.token} />;
}

async function onLogout() {
  try {
    await logout();   // 토큰이 붙어 나가야 하므로 세션을 지우기 전에 부른다. 실패해도 로그아웃은 진행
  } catch { /* 무시 */ }
  clearSession();
}

// react-router 를 쓴다면 Routes 로 바꾸세요. 여기서는 의존성 없이 탭 전환.
function Dashboard() {
  const [tab, setTab] = useState("overview");
  const [me, setMe] = useState(null);   // { username, role } — GET /auth/me

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((r) => { if (!cancelled) setMe(r.data); })
      .catch(() => { /* 401 이면 client.js 가 세션을 지운다 */ });
    return () => { cancelled = true; };
  }, []);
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
        <span className="text-xs text-slate-600" title={me?.role ?? ""}>{me?.username ?? "…"}</span>
        <button onClick={onLogout} className="text-sm px-3 py-1 rounded border border-slate-300 text-slate-600">
          로그아웃
        </button>
      </nav>

      {tab === "overview" ? (
        <OverviewPage deviceId={deviceId} runId={runId} />
      ) : (
        <CellDetailPage deviceId={deviceId} runId={runId} />
      )}
    </div>
  );
}