import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { rmSync } from 'node:fs'
import process from 'node:process'
import { resolve } from 'node:path'

// public/ 은 빌드 때 그대로 dist/ 로 복사된다. 목업은 개발 서버 전용이므로 빌드 산출물에서는 항상
// MSW 워커 스크립트를 지운다. (등록 코드는 main.jsx 의 import.meta.env.DEV 분기라 번들에도 없다)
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

export default defineConfig(() => ({
  plugins: [react(), tailwindcss(), excludeMswWorker()],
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
