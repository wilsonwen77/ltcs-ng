/**
 * 可插拔 OCR client 介面契約（Lane-I scaffold）。
 *
 * 供應商（Gemini／其他）以此介面抽象；worker 只依賴介面，不綁定廠牌。
 * 預設實作 StubOcrClient（無金鑰可跑）；GeminiOcrClient 為 stub（金鑰/成本=紅線，待 Wilson）。
 */

/** OCR 輸入來源：擇一。scaffold 僅定義型別，不含真實下載/解碼。 */
export type OcrSource =
  | { kind: 'local-file'; mimeType: string; handle: string; bytes: number; expiresAt: string }
  | { kind: 'base64'; mimeType: string; data: string }
  | { kind: 'uri'; mimeType: string; uri: string };

/** 單一辨識區塊（版面/信心，供下游去識別定位；可選）。 */
export interface OcrBlock {
  text: string;
  /** 0..1；供應商未提供時省略。 */
  confidence?: number;
  /** 版面框 [x, y, w, h]（正規化 0..1）；供應商未提供時省略。 */
  bbox?: [number, number, number, number];
}

/** OCR 辨識結果。text=全文；blocks=分區（可選）。 */
export interface OcrResult {
  jobId: string;
  /** M4：結果帶 tenant，避免跨租戶錯配。 */
  tenant: string;
  provider: string;
  text: string;
  blocks?: OcrBlock[];
  /** 整體信心 0..1（可選）。 */
  confidence?: number;
}

/** BullMQ 可保存的結果；原始 OCR 文字只放在加密 artifact，不得進 Redis。 */
export interface OcrStoredResult {
  jobId: string;
  tenant: string;
  provider: string;
  textHandle: string;
  confidence?: number;
}

/** 一筆 OCR 工作（佇列 job.data）。tenant 供下游租戶/去識別，不在此落庫。 */
export interface OcrJob {
  jobId: string;
  tenant: string;
  source: OcrSource;
}

/**
 * 可插拔 OCR client。實作須為無副作用於病人資料落庫的純辨識呼叫。
 * 無法在未配置金鑰時安全執行者，須擲 {@link OcrNotConfiguredError}（fail-closed、不靜默外呼）。
 */
export interface OcrClient {
  /** 供應商識別（寫入 result.provider，利於稽核）。 */
  readonly provider: string;
  /** 辨識一筆 job；成功回 OcrResult，否則擲錯。 */
  recognize(job: OcrJob): Promise<OcrResult>;
}

/** 供應商未配置（如 gemini 模式但無金鑰）→ fail-closed，不 retry、不外呼。 */
export class OcrNotConfiguredError extends Error {
  readonly code = 'LTCS-OCR-001';
  constructor(provider: string) {
    super(`LTCS-OCR-001 OCR provider "${provider}" 未配置（金鑰/設定缺；紅線待 Wilson）`);
    this.name = 'OcrNotConfiguredError';
  }
}

/** 辨識失敗（可 retry）。 */
export class OcrRecognitionError extends Error {
  readonly code = 'LTCS-OCR-002';
  constructor(message: string, readonly cause?: unknown) {
    super(`LTCS-OCR-002 OCR 辨識失敗: ${message}`);
    this.name = 'OcrRecognitionError';
  }
}

/**
 * 輸入圖片超過大小上限 → fail-closed 退件（不呼叫付費 API、不 retry）。
 * NEW VECTOR 防線：限制 input 規模，使單次成本有確定上界。
 */
export class OcrInputTooLargeError extends Error {
  readonly code = 'LTCS-OCR-006';
  constructor(readonly bytes: number, readonly maxBytes: number) {
    super(`LTCS-OCR-006 輸入圖片過大（${bytes} > ${maxBytes} bytes）→ fail-closed 退件`);
    this.name = 'OcrInputTooLargeError';
  }
}

/** 敏感藥袋／處方箋影像不得送外部雲端；文字去識別閘完成前固定阻擋。 */
export class OcrCloudImageBlockedError extends Error {
  readonly code = 'LTCS-OCR-007';
  constructor() {
    super('LTCS-OCR-007 敏感醫療影像不得送 Gemini；只允許本機 OCR 後、通過去識別檢核的最小文字');
    this.name = 'OcrCloudImageBlockedError';
  }
}

export class OcrSourceExpiredError extends Error {
  readonly code = 'LTCS-OCR-015';
  constructor() {
    super('LTCS-OCR-015 本機 OCR 檔案 handle 已過期或期限無效，拒絕處理');
    this.name = 'OcrSourceExpiredError';
  }
}

/**
 * 月度成本上限已達／將超 → fail-closed（不呼叫付費 API、不 retry）。
 * 金流紅線：不得靜默超支（Wilson 2026-10-26，月上限 US$20）。
 */
export class OcrCostLimitError extends Error {
  readonly code = 'LTCS-OCR-003';
  constructor(readonly period: string, readonly limitUsd: number) {
    super(`LTCS-OCR-003 OCR 月度成本上限 US$${limitUsd} 已達/將超（${period}）→ fail-closed`);
    this.name = 'OcrCostLimitError';
  }
}
