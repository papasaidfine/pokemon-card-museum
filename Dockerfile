# syntax=docker/dockerfile:1

# --- build the web UI ---------------------------------------------------------
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml* ./
RUN pnpm install --frozen-lockfile
COPY vite.config.js ./
COPY vendor ./vendor
COPY tools/scope-card-css.js ./tools/scope-card-css.js
COPY web ./web
RUN pnpm build

# --- runtime dependencies only --------------------------------------------------
FROM node:24-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml* ./
RUN pnpm install --frozen-lockfile --prod

# --- the app --------------------------------------------------------------------
FROM node:24-slim
ENV NODE_ENV=production \
    PORT=8080 \
    ASSETS_DIR=/data/assets \
    USERDATA_DIR=/data/userdata
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY tools ./tools
# tools/lib/effects.js reads upstream's alternate-art list
COPY vendor/pokemon-cards-css/src/alternate-arts.json ./vendor/pokemon-cards-css/src/alternate-arts.json
COPY LICENSE ./
COPY --from=build /app/dist ./dist
COPY docker-entrypoint.sh /usr/local/bin/museum
RUN chmod +x /usr/local/bin/museum && mkdir -p /data/assets /data/userdata && chmod 777 /data/assets /data/userdata

EXPOSE 8080
VOLUME ["/data/assets", "/data/userdata"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

ENTRYPOINT ["museum"]
CMD ["serve"]
