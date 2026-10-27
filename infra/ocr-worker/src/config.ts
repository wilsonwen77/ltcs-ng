/**
 * 環境設定讀取（Lane-I scaffold）。
 * 金鑰只從 env 讀，**絕不 hardcode、絕不印出值**（Wilson 2026-10-26 紅線）。
 */

import { estimatePerCallUsd, DEFAULT_MAX_IMAGE_TOKENS, DEFAULT_MAX_PROMPT_TOKENS } from './pricing';

export type OcrProvider = 'stub' | 'gemini';

export interface OcrConfig {
  provider: OcrProvider;
  redisUrl: string;
  /** M3：成本帳本專用 redis（獨立實例、appendfsync always），與 BullMQ queue redis 隔離。 */
  costRedisUrl: string;
  queueName: string;
  concurrency: number;
  monthlyLimitUsd: number;
  /** NEW VECTOR：每次呼叫的保守成本上界（動態，依官方定價/token 上限算，非固定）。 */
  estCostPerCallUsd: number;
  /** NEW VECTOR：inline 圖片 base64 大小上限（bytes）；超過 fail-closed 退件。 */
  maxImageBytes: number;
  /** NEW VECTOR：強制最大輸出 token（寫入 generationConfig）。 */
  maxOutputTokens: number;
  artifactDir: string;
  artifactKey?: string;
  gemini: {
    /** 僅標記是否存在，**不**在任何地方回傳/列印實際金鑰值。 */
    apiKeyPresent: boolean;
    apiKey?: string;          // 僅在 adapter 內部使用，不得 log
    model: string;
    /** 寫死 Google 官方端點；禁用任何中國模型/端點（Qwen/Paddle 等）。 */
    apiBase: string;
  };
}

/** 唯一允許的 Gemini 官方 origin（C1：白名單精確鎖，非黑名單）。 */
const GOOGLE_ORIGIN = 'https://generativelanguage.googleapis.com';
/** M1：月度成本程式硬上限（env 只能更低、不得高於此）。 */
export const HARD_MONTHLY_CAP_USD = 20;
/** M1：估價下限（不得趨零而變相無限呼叫）。 */
export const EST_FLOOR_USD = 0.005;

/**
 * C1：白名單精確比對——apiBase 的 origin(scheme+host) 必須**完全等於** Google 官方；
 * 任何子字串/後綴/大小寫變體（如 ...googleapis.com.evil.example）一律 fail-closed 拒啟。
 */
function assertAllowedOrigin(apiBase: string): void {
  let origin: string;
  try {
    const u = new URL(apiBase);
    origin = `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    throw new Error(`LTCS-OCR-004 無效端點 URL（只允許 Gemini 官方 origin）`);
  }
  if (origin !== GOOGLE_ORIGIN) {
    throw new Error(`LTCS-OCR-004 端點非白名單（只允許 ${GOOGLE_ORIGIN}）: ${origin}`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): OcrConfig {
  const provider = (env.OCR_PROVIDER === 'gemini' ? 'gemini' : 'stub') as OcrProvider;
  const apiKey = env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim() !== '' ? env.GEMINI_API_KEY : undefined;
  const apiBase = (env.GEMINI_API_BASE && env.GEMINI_API_BASE.trim() !== '') ? env.GEMINI_API_BASE.trim() : GOOGLE_ORIGIN;

  // C1：白名單精確鎖 Google origin（黑名單已廢除）。
  assertAllowedOrigin(apiBase);

  // M1：月上限夾在硬上限之下（env 只能更低）。
  const reqLimit = toPosNum(env.OCR_MONTHLY_LIMIT_USD, HARD_MONTHLY_CAP_USD);
  const monthlyLimitUsd = Math.min(reqLimit, HARD_MONTHLY_CAP_USD);

  // NEW VECTOR：每次呼叫預留＝保守成本上界（動態）。定價預設偏高於官方 flash 真實值，env 可再調（通常調更保守）。
  const maxOutputTokens = toPosInt(env.OCR_MAX_OUTPUT_TOKENS, 2048);
  const estRaw = estimatePerCallUsd({
    inputUsdPer1k: toPosNum(env.GEMINI_INPUT_USD_PER_1K, 0.0002),   // $0.20/1M（高於 flash 實際 ~$0.075/1M）
    outputUsdPer1k: toPosNum(env.GEMINI_OUTPUT_USD_PER_1K, 0.0008), // $0.80/1M（高於實際 ~$0.30/1M）
    maxImageTokens: toPosInt(env.OCR_MAX_IMAGE_TOKENS, DEFAULT_MAX_IMAGE_TOKENS),
    maxPromptTokens: DEFAULT_MAX_PROMPT_TOKENS,
    maxOutputTokens,
    safetyFactor: toPosNum(env.OCR_COST_SAFETY_FACTOR, 2),
  });
  const estCostPerCallUsd = Math.max(estRaw, EST_FLOOR_USD);

  return {
    provider,
    redisUrl: env.REDIS_URL || 'redis://redis:6379',
    costRedisUrl: env.OCR_COST_REDIS_URL || 'redis://ocr-cost-redis:6379',
    queueName: env.OCR_QUEUE_NAME || 'ocr-jobs',
    concurrency: toPosInt(env.OCR_CONCURRENCY, 2),
    monthlyLimitUsd,
    estCostPerCallUsd,
    maxImageBytes: toPosInt(env.OCR_MAX_IMAGE_BYTES, 7_000_000),
    maxOutputTokens,
    artifactDir: env.OCR_ARTIFACT_DIR || '/var/lib/ltcs-ocr/artifacts',
    artifactKey: env.OCR_ARTIFACT_KEY,
    gemini: {
      apiKeyPresent: apiKey !== undefined,
      apiKey,
      model: env.GEMINI_MODEL || 'gemini-1.5-flash',
      apiBase,
    },
  };
}

function toPosInt(v: string | undefined, dflt: number): number {
  const n = v ? parseInt(v, 10) : NaN;
  return Number.isInteger(n) && n > 0 ? n : dflt;
}
function toPosNum(v: string | undefined, dflt: number): number {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : dflt;
}
