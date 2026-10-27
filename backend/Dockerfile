# syntax=docker/dockerfile:1
# LTCS-NG backend BFF (NestJS) — multi-stage：deps → build → (test | runner)
# Lane-I compose 以 build:{context: ../backend} 接；serving 用預設(runner)，整合測試用 --target test。
ARG NODE_IMAGE=node:20-alpine

# --- deps：完整相依(含 devDeps)，供 build 與 test 共用 (npm ci 需 package-lock.json) ---
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# --- build：編譯 TS → dist (nest build, deleteOutDir) ---
FROM deps AS build
WORKDIR /app
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build
# 🔴 prod 打包活證(M3)：型別表(fhir-type-table.json)必須由 nest-cli assets 實際打進 dist，
#   否則當場 fail 整個 docker build——不靠 runtime fail-closed 兜底，避免產出「啟動才拒」的半殘映像。
#   若此步失敗＝assets 設定失效或來源缺檔，須修 nest-cli.json / src 後重建。
RUN test -f dist/deid/fhir-type-table.json \
  || (echo "[build] FATAL: dist/deid/fhir-type-table.json missing -- M3 type table not packaged into dist; fix nest-cli.json assets or src/deid source" >&2; exit 1)

# --- test：含 devDeps + 原始碼 + 測試，可在 compose 網路內跑整合測試 ---
# Lane-I：`docker build --target test` + 於網內 `REQUIRE_HAPI=1 npm test`
# (真 HAPI/Keycloak 由 compose 網路 + env 注入：FHIR_BASE_URL/KEYCLOAK_TOKEN_URL/FHIR_CLIENT_* 等)。
FROM deps AS test
WORKDIR /app
ENV NODE_ENV=test
COPY tsconfig.json tsconfig.build.json nest-cli.json jest.config.js ./
COPY src ./src
COPY test ./test
CMD ["npm", "test"]

# --- proddeps：僅正式相依，縮小 runtime 體積/攻擊面 ---
FROM ${NODE_IMAGE} AS proddeps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# --- runner：非 root + healthcheck + 僅 dist/prod deps ---
# 🔴 NODE_ENV 預設 production(安全預設)：此時 SmartTokenService C-1 守門會因 P0 無 RS256/JWKS 而「拒啟」。
#   PoC/切換窗口要讓 bff 真啟動，compose 須設 NODE_ENV=development (維持 HS256 PoC)；
#   正式部署則須先佈 RS256/JWKS 才可用 production 啟動。(見 smart-token.service.ts C-1)
FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV DRUG_MASTER_PATH=/app/data/drug-master/master.ndjson
COPY --from=proddeps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3001
# healthcheck 打公開 /health (HealthController 無 SmartAuthGuard，無需授權)
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3001)+'/health',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))"
# 用藥 API 已進正式路由後，主檔是啟動必要條件；缺檔不得產生「容器活著但永遠 503」的假健康狀態。
CMD ["sh", "-c", "test -s \"$DRUG_MASTER_PATH\" || { echo '[startup] FATAL: medication master missing or empty' >&2; exit 1; }; exec node dist/main.js"]
