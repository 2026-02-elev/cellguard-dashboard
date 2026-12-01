// 로그인 세션(관리자 JWT) 저장소. 메모리 + localStorage. (명세 2.1·6.1, 계약 F)
// - 로그인 응답 { access_token, token_type: "Bearer", user: { username, role } } 를 저장한다.
// - localStorage 는 새로고침 뒤에도 로그인을 유지하려고 쓴다 (키 cg_token 은 client.js 가 Bearer 로, WS 는 ?token= 으로 붙인다).
// - 메모리 값이 기준이고, 아래 경우에는 세션을 지운다 → App 이 로그인 화면을 보여준다.
//     만료 시각이 지남 / localStorage 의 토큰이 지워지거나 바뀜(개발자 도구·다른 탭) / API 가 401
// - 만료 시각은 JWT payload 의 exp 만 읽어서 정한다(서명은 검증하지 않는다 — 서명·권한 검증은 Gateway 책임).
//   exp 를 못 읽으면 만료 판정은 서버(401)에 맡긴다.

const TOKEN_KEY = "cg_token";
const EXPIRES_KEY = "cg_token_expires_at";
const USER_KEY = "cg_user";
const CHECK_MS = 1000;

const listeners = new Set();
let current = null;   // { token, expiresAt, user } | null — useSyncExternalStore 용으로 바뀔 때만 새 객체
let timer = null;

const isExpired = (s, now = Date.now()) => {
  if (!s?.expiresAt) return false;
  const ms = Date.parse(s.expiresAt);
  return Number.isFinite(ms) && ms <= now;
};

/** JWT payload 의 exp(초) → ISO 문자열. 형식이 다르면 null */
function jwtExpiry(token) {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const bin = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return Number.isFinite(payload?.exp) ? new Date(payload.exp * 1000).toISOString() : null;
  } catch {
    return null;
  }
}

function readUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? "null");
  } catch {
    return null;
  }
}

function readStorage() {
  const token = localStorage.getItem(TOKEN_KEY);
  return token ? { token, expiresAt: localStorage.getItem(EXPIRES_KEY), user: readUser() } : null;
}

const emit = () => listeners.forEach((fn) => fn());

/** 로그인 응답 { access_token, token_type, user } 를 저장한다 */
export function setSession({ access_token, user = null }) {
  if (!access_token) throw new Error("로그인 응답에 access_token 이 없습니다.");
  const expiresAt = jwtExpiry(access_token);
  localStorage.setItem(TOKEN_KEY, access_token);
  if (expiresAt) localStorage.setItem(EXPIRES_KEY, expiresAt);
  else localStorage.removeItem(EXPIRES_KEY);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  else localStorage.removeItem(USER_KEY);
  current = { token: access_token, expiresAt, user };
  emit();
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(EXPIRES_KEY);
  localStorage.removeItem(USER_KEY);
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

/** client.js 가 요청마다, WS 훅이 접속마다 부른다 */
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
