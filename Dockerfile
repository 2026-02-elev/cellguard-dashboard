# CellGuard Dashboard: Vite 빌드 → nginx 정적 서빙 + /api 를 Gateway로 프록시
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# 프로덕션 빌드는 .env.development 를 읽지 않는다 → 목업(MSW)·목업 계정·인증 우회가 번들에 들어가지 않는다.
# 로그인은 실제 Gateway(POST /api/v1/auth/login, 관리자 JWT)를 쓴다.
# 브라우저는 같은 출처의 /api/v1 로 요청하고, nginx가 그대로 Gateway로 넘긴다.
ENV VITE_API_BASE_URL=/api/v1
# 비우면 wsUrl() 이 접속한 호스트로 wss://<host>/api/v1/ws 를 만든다
ENV VITE_WS_URL=
ENV VITE_USE_MOCK=false
ENV VITE_AUTH_MODE=off
# 빌드 후 산출물에 MSW 워커·목업 계정 값이 없는지 확인한다 (있으면 이미지 빌드 실패)
RUN npm run build && npm run check:dist

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
