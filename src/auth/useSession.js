import { useSyncExternalStore } from "react";
import { getSession, subscribe } from "./session";

/** 현재 세션 { token, expiresAt, user } | null. 로그인·로그아웃·만료·토큰 삭제·401 에 맞춰 다시 그린다 */
export function useSession() {
  return useSyncExternalStore(subscribe, getSession);
}
