import { join } from 'node:path';
import { loadConfig } from './config';
import { createRedis, createQueue } from './queue';
import { RedisCostGate, RedisLike } from './cost-gate';
import { buildOcrClient } from './provider-factory';
import { createOcrWorker } from './worker';
import { EncryptedOcrArtifactStore } from './artifact-store';
import { LocalSourceHandleProducer } from './producer/source-handle';
import { TesseractLocalEngine } from './ocr/tesseract-engine';
import { resolveModelIntegrity } from './ocr/model-integrity';
import { createMedicationOcrWorker } from './ocr/pipeline';
import { reportPharmacistOcrStatus } from './ocr/status-reporter';
import { createLocalAgentServer } from './local-agent-server';

/** 進入點：組裝 config → Redis → 成本閘 → client → worker，並啟動。 */
async function main(): Promise<void> {
  const cfg = loadConfig();
  const artifactKey = cfg.artifactKey ? Buffer.from(cfg.artifactKey, 'base64') : undefined;
  if (!artifactKey || artifactKey.length !== 32) {
    throw new Error('LTCS-OCR-008 OCR_ARTIFACT_KEY 必須是 base64 編碼的 32 bytes；拒絕啟動以免原文進 Redis');
  }

  // 啟動摘要（**不印金鑰值**，只印是否存在）。
  console.log('[ocr-worker] 啟動', JSON.stringify({
    provider: cfg.provider,
    queue: cfg.queueName,
    concurrency: cfg.concurrency,
    monthlyLimitUsd: cfg.monthlyLimitUsd,
    estCostPerCallUsd: cfg.estCostPerCallUsd,
    maxImageBytes: cfg.maxImageBytes,
    maxOutputTokens: cfg.maxOutputTokens,
    costRedisIsolated: cfg.costRedisUrl !== cfg.redisUrl,
    geminiApiKeyPresent: cfg.gemini.apiKeyPresent,
    geminiModel: cfg.gemini.model,
    geminiApiBase: cfg.gemini.apiBase,
  }));

  const connection = createRedis(cfg.redisUrl);          // BullMQ queue（原共用 redis）
  // M3：成本帳本用**獨立** redis 實例（appendfsync always、零遺失），與 BullMQ 隔離不拖累其效能。
  const costConnection = createRedis(cfg.costRedisUrl);
  const costGate = new RedisCostGate(costConnection as unknown as RedisLike, cfg.monthlyLimitUsd);
  const artifacts = new EncryptedOcrArtifactStore(cfg.artifactDir, artifactKey);
  await artifacts.purgeExpired();
  const artifactJanitor = setInterval(() => {
    void artifacts.purgeExpired().catch((error) => console.warn('[ocr-worker] artifact janitor failed', error instanceof Error ? error.message : 'unknown'));
  }, 60_000);
  artifactJanitor.unref?.();
  let localAgentServer: import('node:http').Server | undefined;
  let localAgentProducer: LocalSourceHandleProducer | undefined;

  // 地端藥品 OCR 管線（task B）：OCR_LOCAL_CPU=1 時啟用 producer.parse→TesseractLocalEngine(chi_tra,地端 CPU)→
  // 結構化+信心分層→加密 artifact 的端到端路徑；否則維持既有 provider（stub/gemini）路徑。影像鎖地端、原文不進 Redis。
  const localCpu = process.env.OCR_LOCAL_CPU === '1';
  const worker = localCpu
    ? (() => {
        const registryDir = process.env.OCR_SOURCE_REGISTRY_DIR || join(cfg.artifactDir, 'source-registry');
        const producer = new LocalSourceHandleProducer(registryDir, undefined, {
          sourceRoot: process.env.OCR_SOURCE_ROOT,
        });
        localAgentProducer = producer;
        // 模型完整性（Codex 整合退修 Major #2）：本機 CPU 模式**必須**驗證模型 sha256，缺少即 fail-closed
        // 拒絕啟動（不再只警告後以未綁定內容的 URL 下載）；僅明示 OCR_ALLOW_UNVERIFIED_MODEL=1（開發）時略過。
        const modelIntegrity = resolveModelIntegrity(process.env);
        if (!modelIntegrity) {
          console.warn('[ocr-worker] ⚠️ OCR_ALLOW_UNVERIFIED_MODEL=1：略過模型完整性（僅限開發；正式部署禁用）');
        }
        const engine = new TesseractLocalEngine({
          ...(modelIntegrity ? { modelIntegrity } : {}),
          ...(process.env.OCR_MODEL_CACHE_DIR ? { cachePath: process.env.OCR_MODEL_CACHE_DIR } : {}),
        });
        console.log('[ocr-worker] 地端 CPU OCR 管線啟用（tesseract.js chi_tra；影像鎖地端、原文不進 Redis）');
        return createMedicationOcrWorker(cfg.queueName, connection, producer, engine, cfg.concurrency, artifacts);
      })()
    : createOcrWorker(
        cfg.queueName,
        connection,
        buildOcrClient(cfg, costGate, { onFallback: (reason) => console.warn('[ocr-worker] fallback:', reason) }),
        cfg.concurrency,
        artifacts,
      );
  worker.on('completed', (job) => console.log('[ocr-worker] completed', job.id));
  const statusUrl = process.env.PHARMACIST_STATUS_URL;
  const localAgentPort = Number(process.env.OCR_LOCAL_AGENT_PORT ?? 0);
  const localAgentToken = process.env.OCR_LOCAL_AGENT_TOKEN ?? '';
  if (localCpu && localAgentPort > 0 && localAgentToken && localAgentProducer) {
    const sourceRoot = process.env.OCR_SOURCE_ROOT || join(cfg.artifactDir, 'sources');
    const registryDir = process.env.OCR_SOURCE_REGISTRY_DIR || join(cfg.artifactDir, 'source-registry');
    localAgentServer = createLocalAgentServer({ port: localAgentPort, token: localAgentToken, sourceRoot, registryDir, queue: createQueue(cfg.queueName, connection), allowOrigin: process.env.OCR_LOCAL_AGENT_ALLOW_ORIGIN });
    await new Promise<void>((resolve, reject) => { localAgentServer!.once('error', reject); localAgentServer!.listen(localAgentPort, '127.0.0.1', () => resolve()); });
    console.log('[ocr-worker] local agent listener 啟用（loopback only；原圖不進 BFF/Redis）');
  }
  if (localCpu && statusUrl) {
    worker.on('completed', (job, result) => {
      if (!result || typeof result !== 'object' || !('reviewRequired' in result) || (result as { reviewRequired?: unknown }).reviewRequired !== true) return;
      const sourceHandle = job.data.source.kind === 'local-file' ? job.data.source.handle : '';
      void reportPharmacistOcrStatus(statusUrl, result as import('./ocr/pipeline').MedicationOcrStoredResult, sourceHandle)
        .catch((error) => console.warn('[ocr-worker] pharmacist status 回報失敗', error instanceof Error ? error.message : 'unknown'));
    });
  }
  worker.on('failed', (job, err) => console.warn('[ocr-worker] failed', job?.id, err?.name, err?.message));

  const shutdown = async () => {
    console.log('[ocr-worker] 關閉中…');
    await worker.close();
    if (localAgentServer) await new Promise<void>((resolve) => localAgentServer!.close(() => resolve()));
    clearInterval(artifactJanitor);
    await connection.quit();
    await costConnection.quit();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  console.error('[ocr-worker] 啟動失敗', e instanceof Error ? e.message : e);
  process.exit(1);
});
