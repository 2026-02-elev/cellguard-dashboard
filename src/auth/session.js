// [인증 미구현 — 팀 결정 2026-11-25] 인증은 팀 결정으로 미구현. 이 파일은 나중에 인증을 도입할 때 쓴다 (지우면 다시 만들어야 한다).
// Gateway 연결 모드는 VITE_AUTH_MODE=off 라 화면에 나오지 않는다. 목업·발표 백업 모드(VITE_AUTH_MODE=on)에서만 목업 로그인으로 보인다.
// README "로그인 우회" 참고.
// 로그인 세션(토큰) 저장소. 메모리 + localStorage.
// - localStorage 는 새로고침 뒤에도 로그인을 유지하려고 쓴다 (키 cg_token 은 client.js 가 Bearer 로 붙인다).
// - 메모리 값이 기준이고, 아래 경우에는 세션을 지운다 → App 이 로그인 화면을 보여준다.
//     expires_at 이 지남 / localStorage 의 토큰이 지워지거나 바뀜(개발자 도구·다른 탭) / API 가 401
// - 토큰 내용을 해석하지 않는다. 서명·권한 검증은 Gateway 책임이고, 프론트는 expires_at 만 본다.

const TOKEN_KEY = "cg_token";
const EXPIRES_KEY = "cg_token_expires_at";
const CHECK_MS = 1000;

const listeners = new Set();
let current = null;   // { token, expiresAt } | null — useSyncExternalStore 용으로 바뀔 때만 새 객체
let timer = null;

const isExpired = (s, now = Date.now()) => {
  if (!s?.expiresAt) return false;            // 서버가 만료 시각을 주지 않으면 만료 판정은 서버(401)에 맡긴다
  const ms = Date.parse(s.expiresAt);
  return Number.isFinite(ms) && ms <= now;
};

function readStorage() {
  const token = localStorage.getItem(TOKEN_KEY);
  return token ? { token, expiresAt: localStorage.getItem(EXPIRES_KEY) } : null;
}

const emit = () => listeners.forEach((fn) => fn());

/** 로그인 응답 { token, expires_at } 을 저장한다 */
export function setSession({ token, expires_at }) {
  localStorage.setItem(TOKEN_KEY, token);
  if (expires_at) localStorage.setItem(EXPIRES_KEY, expires_at);
  else localStorage.removeItem(EXPIRES_KEY);
  current = { token, expiresAt: expires_at ?? null };
  emit();
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(EXPIRES_KEY);
  if (current) {
    current = null;
    emit();
  }
}

/** 저장소와 메모리를 맞추고 만료를 확인한다 */
export function checkSession() {
  const stored = readStorage();
  // 저장소가 기준: 지워졌으면 로그아웃, 다른 탭에서 다시 로그인했거나 만료 시각이 바뀌었으면 그 값을 따른다
  if (stored?.token !== current?.token || stored?.expiresAt !== current?.expiresAt) {
    current = stored;
    emit();
  }
  if (isExpired(current)) clearSession();
  return current;
}

export const getSession = () => current;

/** client.js 가 요청마다 부른다 */
export const getToken = () => checkSession()?.token ?? null;

/** useSyncExternalStore 구독. 구독자가 있는 동안만 1초마다 확인한다 */
export function subscribe(fn) {
  listeners.add(fn);
  if (!timer) {
    timer = setInterval(checkSession, CHECK_MS);
    window.addEventListener("storage", checkSession);   // 다른 탭의 변경은 즉시
  }
  return () => {
    listeners.delete(fn);
    if (!listeners.size) {
      clearInterval(timer);
      timer = null;
      window.removeEventListener("storage", checkSession);
    }
  };
}

// 모듈 로드 시 새로고침 전 세션을 복원한다 (만료됐으면 지운다)
current = readStorage();
if (isExpired(current)) clearSession();
