FROM node:24-bookworm-slim AS deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim AS web-builder
WORKDIR /app

COPY package.json ./
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci --ignore-scripts --no-audit --no-fund

COPY --from=deps /app/node_modules ./node_modules
COPY contracts ./contracts
COPY server ./server
COPY test/support ./test/support
COPY web ./web
RUN npm --prefix web run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates ffmpeg fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /data \
  && chown node:node /data \
  && chmod 0700 /data

ENV NODE_ENV=production \
    HOST=127.0.0.1 \
    PORT=4310 \
    DATA_DIR=/data \
    PI_AUTH_PATH=/data/pi-auth.json

COPY package.json package-lock.json server.mjs ./
COPY --from=deps /app/node_modules ./node_modules
COPY contracts ./contracts
COPY server ./server
COPY workers ./workers
COPY scripts/build-cli.ts ./scripts/build-cli.ts
COPY scripts/cli ./scripts/cli
COPY --from=web-builder /app/web/dist ./web/dist

USER node
VOLUME ["/data"]
EXPOSE 4310
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "const http = require('node:http'); const port = Number(process.env.PORT || 4310); const headers = process.env.BOTROOM_PUBLIC_ORIGIN ? { host: new URL(process.env.BOTROOM_PUBLIC_ORIGIN).host } : {}; const req = http.get({ host: '127.0.0.1', port, path: '/api/access', headers }, (res) => { res.resume(); process.exit(res.statusCode && res.statusCode < 400 ? 0 : 1); }); req.on('error', () => process.exit(1)); req.setTimeout(4000, () => { req.destroy(); process.exit(1); });"]

CMD ["node", "server.mjs"]
