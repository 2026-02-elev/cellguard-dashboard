# CellGuard Dashboard: Vite 빌드 → nginx 정적 서빙 + /api 를 Gateway로 프록시
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# 프로덕션 빌드는 .env.development 를 읽지 않는다. 목업 관리자 계정(VITE_MOCK_ADMIN_*)을 쓰도록 .env 로 복사한다.
RUN cp .env.development .env
# 브라우저는 같은 출처의 /api/v1 로 요청하고, nginx가 그대로 Gateway로 넘긴다 (환경 변수가 .env 보다 우선).
# VITE_USE_MOCK=auth: Gateway 에 로그인 API 가 생기기 전까지 로그인만 목업, 데이터는 실제 Gateway.
# 로그인 API 가 생기면 false 로 바꾼다.
ENV VITE_API_BASE_URL=/api/v1
# .env.development 의 WS 주소(ws://localhost:3000/…)는 서버에서 쓸 수 없다. 비우면 wsUrl() 이 접속한 호스트로 만든다.
ENV VITE_WS_URL=
ENV VITE_USE_MOCK=auth
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
