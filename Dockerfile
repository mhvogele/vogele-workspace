# VOGELE Workspace – ein Container für Server und Oberfläche.
# Bauen:   docker build -t vogele-workspace .
# Starten: siehe docker-compose.yml bzw. docs/BETRIEB-MITTWALD.md

FROM node:22.23-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY packages ./packages
COPY modules ./modules
COPY apps ./apps
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json tsconfig.json vitest.config.ts ./
RUN npm run build

FROM node:22.23-alpine AS run
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data NODE_NO_WARNINGS=1
# Speichergrenze für Node: etwa drei Viertel des Container-Speichers (bei 1 GB: 768). Beim Start überschreibbar.
ENV NODE_OPTIONS=--max-old-space-size=768
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY --from=build /app/packages ./packages
COPY --from=build /app/modules ./modules
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/web/package.json ./apps/web/package.json
COPY --from=build /app/apps/web/dist ./apps/web/dist
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force \
  && mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "apps/server/dist/server.js"]
