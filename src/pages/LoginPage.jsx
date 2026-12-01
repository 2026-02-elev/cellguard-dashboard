// 관리자 로그인 (명세 2.1·6.1, 계약 F). Gateway POST /api/v1/auth/login 이 JWT 를 발급한다.
// 관리자 계정은 Gateway 의 scripts/create-admin.js 로 만든다 (회원가입 화면 없음).
import { useState } from "react";
import { login } from "../api/auth";
import { setSession } from "../auth/session";

/** 관리자 로그인. 성공하면 세션을 저장하고 App 이 대시보드로 바꾼다 */
export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await login(username.trim(), password);
      setSession(res.data);   // { access_token, token_type: "Bearer", user: { username, role } }
    } catch (err) {
      // v0.1 6장 오류 형식의 message 를 그대로 보여준다 (client.js 가 err.message 로 꺼내 둔다)
      setError(err.status === 429 ? `${err.message} (로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도하세요)`
        : err.code === "NETWORK_ERROR" ? `서버에 연결하지 못했습니다: ${err.message}` : err.message);
      setPassword("");
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
      <form onSubmit={onSubmit} className="bg-white rounded border border-slate-200 p-6 w-full max-w-sm">
        <h1 className="text-xl font-bold text-slate-800 mb-1">CellGuard 대시보드</h1>
        <p className="text-sm text-slate-500 mb-5">관리자 로그인</p>

        <label className="block text-sm text-slate-700 mb-1" htmlFor="login-username">아이디</label>
        <input
          id="login-username" name="username" autoComplete="username" required autoFocus
          value={username} onChange={(e) => setUsername(e.target.value)}
          className="w-full border border-slate-300 rounded px-3 py-2 mb-3 text-sm"
        />

        <label className="block text-sm text-slate-700 mb-1" htmlFor="login-password">비밀번호</label>
        <input
          id="login-password" name="password" type="password" autoComplete="current-password" required
          value={password} onChange={(e) => setPassword(e.target.value)}
          className="w-full border border-slate-300 rounded px-3 py-2 mb-4 text-sm"
        />

        {error && (
          <div role="alert" className="bg-red-50 text-red-700 text-sm rounded p-2 mb-4">{error}</div>
        )}

        <button
          type="submit" disabled={submitting}
          className="w-full bg-slate-800 text-white text-sm rounded py-2 disabled:opacity-60"
        >
          {submitting ? "로그인 중…" : "로그인"}
        </button>
      </form>
    </div>
  );
}
