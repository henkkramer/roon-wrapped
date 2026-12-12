FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --allow-remote=root --no-fund --no-audit
FROM build AS runtime-deps
RUN npm prune --omit=dev --no-fund --no-audit --offline
FROM build AS dashboard
COPY src ./src
COPY index.html tsconfig.json ./
RUN npm run build
FROM node:24-trixie-slim AS web
WORKDIR /app
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY --from=dashboard /app/dist ./dist
COPY server ./server
COPY package.json ./
RUN mkdir -p /state && chown node:node /state
USER node
ENV STATE_DIR=/state
CMD ["node","server/main.mjs"]
FROM node:24-trixie-slim AS loom-package
WORKDIR /app
COPY scripts/install-loom.sh scripts/install-loom.sh
USER root
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates
RUN sh scripts/install-loom.sh /opt/loom
FROM node:24-trixie-slim AS collector
RUN apt-get update && apt-get install -y --no-install-recommends libasound2t64 libpipewire-0.3-0t64 libsystemd0 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=loom-package /opt/loom/squashfs-root/usr /opt/loom/usr
COPY server ./server
COPY collector ./collector
COPY package.json ./
RUN mkdir -p /state && chown node:node /state
ENV STATE_DIR=/state LOOM_BIN=/opt/loom/usr/bin/loomd LOOM_LIB_DIR=/opt/loom/usr/lib
USER node
CMD ["node","collector/main.mjs"]
