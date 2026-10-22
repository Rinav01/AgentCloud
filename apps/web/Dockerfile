# Build context: apps/web
#   docker build -t agentcloud-web apps/web
#   docker run -p 8080:80 -e BACKEND_URL=http://backend:8000 agentcloud-web

FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install --no-audit --no-fund
COPY . .
ARG VITE_GITHUB_APP_INSTALL_URL
ENV VITE_GITHUB_APP_INSTALL_URL=$VITE_GITHUB_APP_INSTALL_URL
RUN npm run build

FROM nginx:1.27-alpine
# BACKEND_URL is substituted into the nginx config at container start.
ENV BACKEND_URL=http://backend:8000
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
