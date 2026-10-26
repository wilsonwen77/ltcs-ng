# ltcsng-ocr-worker — multi-stage（builder 編 TS → runner 僅 prod deps）
FROM node:20-bookworm-slim AS builder
WORKDIR /app
COPY package.json ./
# 無 lockfile 時用 install；有 lockfile 改 npm ci。
RUN npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=builder /app/dist ./dist
# 非 root 執行
USER node
CMD ["node", "dist/index.js"]
