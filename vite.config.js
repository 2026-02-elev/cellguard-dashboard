import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { rmSync } from 'node:fs'
import process from 'node:process'
import { resolve } from 'node:path'

// public/ 은 빌드 때 그대로 dist/ 로 복사된다. 목업을 쓰지 않는 빌드(VITE_USE_MOCK 가 true·auth 가 아님)에서는
// MSW 워커 스크립트를 산출물에서 지운다. (등록 코드는 main.jsx 의 VITE_USE_MOCK 분기라 번들에도 없다)
function excludeMswWorker() {
  let outDir
  return {
    name: 'exclude-msw-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      rmSync(resolve(outDir, 'mockServiceWorker.js'), { force: true })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(),
    ...(['true', 'auth'].includes(loadEnv(mode, process.cwd(), 'VITE_').VITE_USE_MOCK) ? [] : [excludeMswWorker()])],
  server: {
    proxy: {
      '/api': {
        // 로컬 Gateway 가 기본. 서버 Gateway 로 붙여 볼 때: VITE_PROXY_TARGET=https://cellguard.misakachan.moe npm run dev
        target: process.env.VITE_PROXY_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
        ws: true,   // 실제 Gateway 의 /api/v1/ws 도 개발 서버를 거쳐 간다
      },
    },
  },
}))
