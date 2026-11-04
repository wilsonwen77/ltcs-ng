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
# 地端 OCR 語言模型【包進映像/安裝包】（Wilson 2026-11-04：包進安裝包、解壓即用、客戶端不下載）。
# .ocr-models/*.gz 由建置前置 `npm run prepare:models` 備妥（gitignore 不入原始碼庫，隨映像配送）。
# 執行期以 OCR_MODEL_DIR=/app/.ocr-models + OCR_MODEL_SHA256 做完整性驗證（LTCS-OCR-029/031），純本機、不外連。
COPY .ocr-models ./.ocr-models
# 建置守門：缺模型就讓 build 失敗，避免出貨「無模型」映像（否則執行期才 fail-closed）。
RUN test -s .ocr-models/chi_tra.traineddata.gz && test -s .ocr-models/eng.traineddata.gz \
  || (echo "OCR 模型缺失：建置前請先在 ocr-worker 執行 'npm run prepare:models'（將 .gz 備妥於 .ocr-models/）" && exit 1)
# 非 root 執行
USER node
CMD ["node", "dist/index.js"]
