#!/usr/bin/env node
/**
 * 建置前置：把 OCR 語言模型備妥於 .ocr-models/，供 Dockerfile 烘進映像/安裝包。
 *
 * 🎯 Wilson 2026-11-04：模型「包進安裝包」——客戶端安裝完解壓即用、絕不下載。
 *    這支腳本【只在組裝安裝包的建置端】跑一次，用來把 .gz 備妥；
 *    .gz 不進 git 原始碼庫（gitignore），改隨映像/安裝包配送，故需本腳本在建置時備齊。
 *
 * 行為（逐模型、冪等、fail-closed）：
 *   1) 本機已有且 sha256 相符 → 跳過（離線、可重跑）。
 *   2) 設了 OCR_MODELS_SRC_DIR（離線預置包目錄）→ 複製並 sha256 驗（不連網）。
 *   3) 否則自 manifest 來源一次性下載 → sha256 驗 → 寫入。
 *   任一模型 sha256 不符或取不到 → 非零退出，絕不出貨無效/被掉包的模型。
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..'); // infra/ocr-worker
const modelDir = join(root, '.ocr-models');
const manifest = JSON.parse(await readFile(join(root, 'models.manifest.json'), 'utf8'));

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function ensureModel(m) {
  const dest = join(modelDir, m.file);

  // 1) 本機已備妥且 sha256 相符 → 跳過（冪等、離線）。
  try {
    const buf = await readFile(dest);
    if (sha256(buf) === m.sha256) {
      console.log(`[prepare-models] OK（已存在、sha256 相符）：${m.file}`);
      return;
    }
    console.log(`[prepare-models] 既有 ${m.file} sha256 不符 → 重新取得`);
  } catch {
    /* 缺檔，往下取得 */
  }

  await mkdir(modelDir, { recursive: true });

  // 2) 離線預置包（OCR_MODELS_SRC_DIR）→ 複製 + 驗（完全不連網，供 air-gap 建置端）。
  const srcDir = process.env.OCR_MODELS_SRC_DIR;
  if (srcDir) {
    const buf = await readFile(join(srcDir, m.file));
    if (sha256(buf) !== m.sha256) {
      throw new Error(`離線預置 ${m.file} sha256 不符，拒絕採用`);
    }
    await writeFile(dest, buf);
    console.log(`[prepare-models] 已從離線預置包複製並驗證：${m.file}`);
    return;
  }

  // 3) 建置端一次性下載（客戶端不會走這條）→ sha256 驗 → 寫入。
  const url = `${manifest.langPathBase}/${m.file}`;
  console.log(`[prepare-models] 下載（建置端一次性）：${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下載失敗 ${url}：HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256(buf);
  if (got !== m.sha256) {
    throw new Error(`下載 ${m.file} sha256 不符（got ${got.slice(0, 12)}… 期望 ${m.sha256.slice(0, 12)}…）→ 拒絕寫入`);
  }
  await writeFile(dest, buf);
  console.log(`[prepare-models] 已下載並驗證：${m.file}`);
}

let failed = 0;
for (const m of manifest.models) {
  try {
    await ensureModel(m);
  } catch (e) {
    failed++;
    console.error(`[prepare-models] 失敗：${m.file} → ${e.message}`);
  }
}
if (failed > 0) {
  console.error(`[prepare-models] ${failed} 個模型未備妥，fail-closed 退出（不可出貨無效映像）`);
  process.exit(1);
}
console.log('[prepare-models] 全部模型已備妥並通過 sha256 驗證；可建置映像/安裝包（客戶端不下載）。');
