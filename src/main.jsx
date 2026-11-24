import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

async function bootstrap() {
  // worker.start() 가 끝나기 전에 new WebSocket() 이 실행되면 패치 전의 진짜 WebSocket 이
  // 쓰여서 가로채지 못한다. 그래서 반드시 start 완료 후에 렌더한다.
  // 동적 import 라서 프로덕션 빌드에는 MSW 코드가 들어가지 않는다.
  if (import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === 'true') {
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
