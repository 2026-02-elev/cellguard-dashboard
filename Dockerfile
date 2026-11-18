# CellGuard Dashboard: Vite 빌드 → nginx 정적 서빙 + /api 를 Gateway로 프록시
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# 브라우저는 같은 출처의 /api 로 요청하고, nginx가 Gateway로 넘긴다
ENV VITE_API_BASE_URL=/api
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
