import { loadConfig } from './config';
import { createRedis } from './queue';
import { RedisCostGate, RedisLike } from './cost-gate';
import { buildOcrClient } from './provider-factory';
import { createOcrWorker } from './worker';
import { EncryptedOcrArtifactStore } from './artifact-store';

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
  const client = buildOcrClient(cfg, costGate, {
    onFallback: (reason) => console.warn('[ocr-worker] fallback:', reason),
  });
  const artifacts = new EncryptedOcrArtifactStore(cfg.artifactDir, artifactKey);
  await artifacts.purgeExpired();
  const artifactJanitor = setInterval(() => {
    void artifacts.purgeExpired().catch((error) => console.warn('[ocr-worker] artifact janitor failed', error instanceof Error ? error.message : 'unknown'));
  }, 60_000);
  artifactJanitor.unref?.();

  const worker = createOcrWorker(cfg.queueName, connection, client, cfg.concurrency, artifacts);
  worker.on('completed', (job) => console.log('[ocr-worker] completed', job.id));
  worker.on('failed', (job, err) => console.warn('[ocr-worker] failed', job?.id, err?.name, err?.message));

  const shutdown = async () => {
    console.log('[ocr-worker] 關閉中…');
    await worker.close();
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
