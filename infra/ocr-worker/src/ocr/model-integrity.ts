/**
 * 地端 CPU OCR 模型完整性解析（Codex 整合退修 Major #2）。
 *
 * 原本：本機 CPU 模式下若缺 OCR_MODEL_DIR/OCR_MODEL_SHA256 只印警告、仍以未綁定內容的 URL 下載模型
 * ＝完整性可旁路。現改為 **fail-closed**：本機 CPU 模式必須提供模型目錄＋各語言 sha256，
 * 缺少即拒絕啟動；僅在明示 `OCR_ALLOW_UNVERIFIED_MODEL=1`（開發逃生口、非預設）時略過。
 */
export interface ModelIntegrity {
  dir: string;
  sha256: Record<string, string>;
}

export type EnvLike = Record<string, string | undefined>;

/**
 * 解析模型完整性設定。
 * - 有 OCR_MODEL_DIR＋OCR_MODEL_SHA256(合法 JSON) → 回傳 {dir, sha256}（正式路徑）。
 * - OCR_MODEL_SHA256 非合法 JSON → 擲 LTCS-OCR-030。
 * - 缺其一且 OCR_ALLOW_UNVERIFIED_MODEL=1 → 回傳 undefined（開發，略過完整性）。
 * - 缺其一且未設逃生口 → 擲 LTCS-OCR-031（fail-closed，拒絕啟動）。
 */
export function resolveModelIntegrity(env: EnvLike): ModelIntegrity | undefined {
  const dir = env.OCR_MODEL_DIR;
  const shaRaw = env.OCR_MODEL_SHA256;
  if (dir && shaRaw) {
    let sha256: Record<string, string>;
    try {
      sha256 = JSON.parse(shaRaw) as Record<string, string>;
    } catch {
      throw new Error('LTCS-OCR-030 OCR_MODEL_SHA256 非合法 JSON（需 {"<lang>":"<sha256>"}）；拒絕啟動');
    }
    if (!sha256 || typeof sha256 !== 'object' || Array.isArray(sha256) || Object.keys(sha256).length === 0) {
      throw new Error('LTCS-OCR-030 OCR_MODEL_SHA256 需為非空的 {"<lang>":"<sha256>"} 物件；拒絕啟動');
    }
    return { dir, sha256 };
  }
  if (env.OCR_ALLOW_UNVERIFIED_MODEL === '1') {
    return undefined; // 開發逃生口：明示略過模型完整性（正式部署禁用）。
  }
  throw new Error(
    'LTCS-OCR-031 地端 CPU 模式必須設定 OCR_MODEL_DIR＋OCR_MODEL_SHA256 以強制模型完整性；' +
    '缺少即 fail-closed 拒絕啟動（開發可明示 OCR_ALLOW_UNVERIFIED_MODEL=1 略過）',
  );
}
