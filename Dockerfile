# Cincinnemi as a container image. Build with:  docker build -t cincinnemi .
# The server has no runtime packages, so the final image holds only Node.js, FFmpeg, the
# server and the built web interface.

FROM node:24-trixie-slim AS web
WORKDIR /src
COPY package.json package-lock.json vite.config.ts ./
RUN npm ci --no-audit --no-fund
COPY web ./web
RUN npm run build

FROM node:24-trixie-slim
# FFmpeg converts video. The graphics drivers let it use an Intel or AMD card when the host
# shares /dev/dri with the container; without one, conversion runs on the processor.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates va-driver-all vainfo \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
COPY server ./server
COPY --from=web /src/dist ./dist

ENV CINCINNEMI_DATA_DIR=/data \
    CINCINNEMI_MEDIA_ROOTS=/media \
    CINCINNEMI_HOST=0.0.0.0 \
    CINCINNEMI_PORT=8484

# The library data lives in a volume, owned by the unprivileged user that runs the server.
RUN mkdir -p /data /media && chown node:node /data
VOLUME /data
EXPOSE 8484
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.CINCINNEMI_PORT || 8484) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

CMD ["node", "--disable-warning=ExperimentalWarning", "server/main.ts"]
