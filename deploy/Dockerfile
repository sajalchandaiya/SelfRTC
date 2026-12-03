# Build:  docker build -f deploy/Dockerfile -t openrtc/server .
FROM node:22-bookworm-slim AS build
# Toolchain in case mediasoup has no prebuilt worker for this platform and must compile it.
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY protocol/package.json protocol/
COPY server/package.json server/
COPY sdks/web/package.json sdks/web/
COPY examples/web-basic/package.json examples/web-basic/
RUN npm ci
COPY protocol protocol
COPY server server
COPY sdks/web sdks/web
COPY examples/web-basic examples/web-basic
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/protocol/package.json protocol/
COPY --from=build /app/protocol/dist protocol/dist
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/sdks/web/browser sdks/web/browser
COPY --from=build /app/sdks/web/sw sdks/web/sw
COPY --from=build /app/examples/web-basic/public examples/web-basic/public
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 7880/tcp 40000-49999/udp 40000-49999/tcp
ENV OPENRTC_DB_PATH=/data/openrtc.db
VOLUME /data
CMD ["node", "--disable-warning=ExperimentalWarning", "server/dist/index.js"]
