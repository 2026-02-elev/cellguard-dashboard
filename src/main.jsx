import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

async function bootstrap() {
  // worker.start() 가 끝나기 전에 new WebSocket() 이 실행되면 패치 전의 진짜 WebSocket 이
  // 쓰여서 가로채지 못한다. 그래서 반드시 start 완료 후에 렌더한다.
  // VITE_USE_MOCK 은 빌드 때 문자열로 박히므로 false 면 MSW 코드가 번들에 들어가지 않는다.
  // 서버(프로덕션 빌드)도 Gateway 인증이 나올 때까지 목업으로 로그인한다 (Dockerfile 이 .env.development → .env).
  // VITE_USE_MOCK: true = 전부 목업, auth = 로그인만 목업(나머지는 실제 Gateway), 그 외 = 목업 없음
  if (['true', 'auth'].includes(import.meta.env.VITE_USE_MOCK)) {
    const { worker } = await import('./mocks/browser')
    // msw 3.x: onUnhandledRequest → onUnhandledFrame (HTTP·WebSocket 공통)
    await worker.start({ onUnhandledFrame: 'bypass' })
  }

  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

bootstrap()
