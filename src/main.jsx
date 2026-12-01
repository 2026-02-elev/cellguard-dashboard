import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

async function bootstrap() {
  // worker.start() 가 끝나기 전에 new WebSocket() 이 실행되면 패치 전의 진짜 WebSocket 이
  // 쓰여서 가로채지 못한다. 그래서 반드시 start 완료 후에 렌더한다.
  // 목업은 개발 서버(vite dev)에서만 쓴다. 프로덕션 빌드는 import.meta.env.DEV 가 false 로 박혀
  // 이 분기와 동적 import 가 통째로 빠진다 → MSW·목업 데이터·목업 계정이 운영 번들에 들어가지 않는다
  // (빌드 후 scripts/check-dist.mjs 가 확인한다). VITE_USE_MOCK=true 면 전부 목업, 그 외는 실제 Gateway.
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
