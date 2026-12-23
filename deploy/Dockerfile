FROM node:26-alpine AS build
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/tsconfig.json ./packages/core/
COPY packages/cli/package.json packages/cli/tsconfig.json ./packages/cli/
COPY server/package.json server/tsconfig.json ./server/
COPY web/package.json web/tsconfig.json ./web/

RUN npm install

COPY packages/core/src ./packages/core/src
COPY packages/cli/src ./packages/cli/src
COPY packages/cli/scripts ./packages/cli/scripts
COPY server/src ./server/src
COPY web ./web

RUN npm run build

FROM node:26-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8090
ENV DATA_DIR=/data

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/package.json ./packages/core/
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/cli/dist/agentgear.mjs ./packages/cli/dist/agentgear.mjs
COPY --from=build /app/server/package.json ./server/
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/web/dist ./web/dist
COPY scripts ./scripts

RUN mkdir -p /data && chown -R 1000:1000 /data
USER 1000:1000
EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8090/healthz || exit 1
CMD ["node", "server/dist/src/index.js"]
