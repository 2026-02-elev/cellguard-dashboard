import { useEffect, useState } from "react";
import OverviewPage from "./pages/OverviewPage";
import CellDetailPage from "./pages/CellDetailPage";
import ControlPage from "./pages/ControlPage";
import AiPage from "./pages/AiPage";
import ModelsPage from "./pages/ModelsPage";
import EventsPage from "./pages/EventsPage";
import TrendPage from "./pages/TrendPage";
import SystemPage from "./pages/SystemPage";
import AlertToaster from "./components/AlertToaster";
import FaultFlash from "./components/FaultFlash";
import DeviceHealthBadge from "./components/DeviceHealthBadge";
import { useFaultAlerts } from "./hooks/useFaultAlerts";
import LoginPage from "./pages/LoginPage";
import { useSession } from "./auth/useSession";
import { clearSession, getSession } from "./auth/session";
import { getMe, logout } from "./api/auth";
import { useActiveRun } from "./hooks/useActiveRun";

// 인증 (명세 2.1·6.1, 계약 F): 등록된 관리자만 로그인한다. Gateway 가 JWT(12시간)를 발급하고,
// REST 는 Authorization: Bearer, WS 는 ?token= 으로 붙인다. 401 이면 세션을 지우고 로그인 화면으로 돌아간다.
//
// 인증 우회. VITE_AUTH_MODE=off 면 로그인 화면을 건너뛴다 (Gateway AUTH_REQUIRED=false 와 짝).
// 운영 빌드도 지금은 off 다 (Dockerfile): 관리자 계정을 두지 않기로 함 (2026-12-02). 로그인을 쓰려면
// Gateway 에 계정을 만들고(scripts/create-admin.js) AUTH_REQUIRED=true, Dockerfile 의 VITE_AUTH_MODE=on 으로 바꾼다.
const AUTH_OFF = import.meta.env.VITE_AUTH_MODE === "off";

// 로그인 전에는 대시보드(개요·셀 상태)를 아예 렌더하지 않는다 → WS·REST 폴링도 시작되지 않는다.
// 로그아웃·만료·토큰 삭제·401 이면 세션이 null 이 되어 대시보드가 언마운트되고(소켓 닫힘) 로그인 화면으로 돌아간다.
export default function App() {
  const session = useSession();
  if (AUTH_OFF) return <Dashboard authOff />;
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

const TABS = [
  ["overview", "개요"],
  ["cells", "셀 상태"],
  ["events", "이벤트"],
  ["ai", "AI 판정"],
  ["trend", "열화·수명"],
  ["models", "모델·OTA"],
  ["control", "제어"],
  ["system", "시스템"],
];

// react-router 를 쓴다면 Routes 로 바꾸세요. 여기서는 의존성 없이 탭 전환.
function Dashboard({ authOff = false }) {
  const [tab, setTab] = useState("overview");
  const [me, setMe] = useState(() => getSession()?.user ?? null);   // { username, role } — 로그인 응답, 이어서 GET /auth/me

  useEffect(() => {
    if (authOff) return;                // 인증 우회 중에는 /auth/me 를 부르지 않는다
    // 새로고침 뒤에도 토큰이 아직 유효한지 서버에 확인한다 (401 → client.js 가 세션을 지운다 → 로그인 화면)
    let cancelled = false;
    getMe()
      .then((r) => { if (!cancelled) setMe(r.data?.user ?? r.data); })
      .catch(() => { /* 401 이면 client.js 가 세션을 지운다 */ });
    return () => { cancelled = true; };
  }, [authOff]);
  // 장비·run 은 서버에서 고른다(온라인 장비의 가장 최근 run). 선택 UI(명세서 7장 장비 드롭다운 등)가 생기면 바꾼다
  const { deviceId, runId, error } = useActiveRun();
  // 엣지 AI 고장 탐지·차단 실시간 알림 — 어느 탭에 있든 뜬다
  const { alerts, toasts, unread, dismiss, markRead, flash, closeFlash } = useFaultAlerts(deviceId);
  const openAi = () => setTab("ai");
  useEffect(() => { if (tab === "ai") markRead(); }, [tab, unread, markRead]);

  return (
    <div className="min-h-screen bg-slate-100">
      <AlertToaster toasts={toasts} onDismiss={dismiss} onOpen={openAi} />
      <FaultFlash alert={flash} onClose={closeFlash} />
      <nav className="bg-white border-b border-slate-200 px-6 py-3 flex gap-4 items-center">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`text-sm px-3 py-1 rounded ${tab === id ? "bg-slate-800 text-white" : "text-slate-600"}`}
          >
            {label}
            {id === "ai" && unread > 0 && (
              <span className="ml-1.5 text-xs px-1.5 rounded-full bg-red-600 text-white">{unread}</span>
            )}
          </button>
        ))}
        <span className="ml-auto text-xs text-slate-400">
          {deviceId ? `${deviceId} / ${runId}` : "장비 확인 중…"}
        </span>
        {/* 연결 상태 배지 — 명세서 8장(마지막 수신 시각으로 연결 상태), GET /devices/{id}/health */}
        {deviceId && <DeviceHealthBadge deviceId={deviceId} />}
        {authOff ? (
          <span className="text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-800" title="VITE_AUTH_MODE=off — 개발 전용 인증 우회">
            개발 모드 (인증 꺼짐)
          </span>
        ) : (
          <>
            <span className="text-xs text-slate-600" title={me?.role ?? ""}>{me?.username ?? "…"}</span>
            <button onClick={onLogout} className="text-sm px-3 py-1 rounded border border-slate-300 text-slate-600">
              로그아웃
            </button>
          </>
        )}
      </nav>

      {tab === "system" ? (
        <SystemPage />
      ) : !runId ? (
        <p className="p-6 text-sm text-slate-500">
          {error ? `장비·실험을 불러오지 못했습니다: ${error} (30초마다 다시 시도합니다)` : "장비·실험을 불러오는 중…"}
        </p>
      ) : tab === "overview" ? (
        <OverviewPage deviceId={deviceId} runId={runId} alerts={alerts} />
      ) : tab === "control" ? (
        <ControlPage deviceId={deviceId} runId={runId} />
      ) : tab === "ai" ? (
        <AiPage deviceId={deviceId} liveCount={alerts.length} />
      ) : tab === "models" ? (
        <ModelsPage deviceId={deviceId} runId={runId} />
      ) : tab === "events" ? (
        <EventsPage deviceId={deviceId} runId={runId} />
      ) : tab === "trend" ? (
        <TrendPage deviceId={deviceId} runId={runId} />
      ) : (
        <CellDetailPage deviceId={deviceId} runId={runId} />
      )}
    </div>
  );
}