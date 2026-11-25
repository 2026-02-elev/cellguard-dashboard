// [인증 미구현 — 팀 결정 2026-11-25] 인증은 팀 결정으로 미구현. 이 파일은 나중에 인증을 도입할 때 쓴다 (지우면 다시 만들어야 한다).
// Gateway 연결 모드는 VITE_AUTH_MODE=off 라 화면에 나오지 않는다. 목업·발표 백업 모드(VITE_AUTH_MODE=on)에서만 목업 로그인으로 보인다.
// README "로그인 우회" 참고.
import { useSyncExternalStore } from "react";
import { getSession, subscribe } from "./session";

/** 현재 세션 { token, expiresAt } | null. 로그인·로그아웃·만료·토큰 삭제·401 에 맞춰 다시 그린다 */
export function useSession() {
  return useSyncExternalStore(subscribe, getSession);
}
