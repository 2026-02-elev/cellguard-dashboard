import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { rmSync } from 'node:fs'
import { resolve } from 'node:path'

// public/ 은 빌드 때 그대로 dist/ 로 복사된다. MSW 워커 스크립트는 개발 전용이므로
// 프로덕션 산출물에서는 지운다. (등록 코드는 main.jsx 의 DEV 분기라 번들에 없다)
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

export default defineConfig({
  plugins: [react(), tailwindcss(), excludeMswWorker()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
})