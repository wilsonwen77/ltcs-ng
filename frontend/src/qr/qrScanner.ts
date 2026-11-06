// T4：QR 掃描純邏輯（與 DOM 解耦，可單元測試）。
// 依據 docs/SPEC-mobile-ux-upgrade.md §13 與附錄 C-low T4：
//   - facingMode 可設前/後鏡頭、可切換（預設後鏡頭 environment）。
//   - 解析結果須通過白名單格式（預設僅 qr_code / code_128 / ean_13，可配置）；
//     非白名單 → 丟 QR_FORMAT_REJECTED。
//   - BarcodeDetector 不存在或相機權限被拒 → 回 fallback 狀態（不丟未捕捉例外）。
// 刻意不依賴任何既有檔案；相機/BarcodeDetector 皆以可注入相依性提供，測試以 mock 取代。

// ── 錯誤碼常數（對外匯出，供元件與測試引用） ──
/** QR 掃描相關錯誤碼。 */
export const QR_ERROR = {
  /** 解析到的條碼格式不在白名單內。 */
  FORMAT_REJECTED: 'QR_FORMAT_REJECTED',
} as const;

/** QR 錯誤碼字面型別。 */
export type QrErrorCode = (typeof QR_ERROR)[keyof typeof QR_ERROR];

/** 帶錯誤碼的 QR 例外；僅用於「可預期的拒絕」（如非白名單格式）。 */
export class QrError extends Error {
  /** 穩定錯誤碼，供上層判斷與測試斷言。 */
  public readonly code: QrErrorCode;

  public constructor(code: QrErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'QrError';
    this.code = code;
    // 修正原型鏈，讓 instanceof QrError 在轉譯為 ES5 目標時仍成立。
    Object.setPrototypeOf(this, QrError.prototype);
  }
}

// ── 前/後鏡頭 ──
/** 相機朝向：environment＝後鏡頭、user＝前鏡頭。 */
export type FacingMode = 'environment' | 'user';

/** 預設鏡頭：後鏡頭（掃碼情境優先）。 */
export const DEFAULT_FACING_MODE: FacingMode = 'environment';

/** 切換前/後鏡頭並回傳切換後的值（純函式，不改參數）。 */
export function toggleFacingMode(current: FacingMode): FacingMode {
  return current === 'environment' ? 'user' : 'environment';
}

// ── fallback 狀態 ──
/** fallback 原因：無 BarcodeDetector、權限被拒、或其他相機錯誤。 */
export type FallbackReason = 'no_barcode_detector' | 'permission_denied' | 'camera_error';

/** fallback 狀態；由 start()/detect() 回傳，代表無法走原生掃碼路徑。 */
export interface FallbackState {
  readonly fallback: true;
  readonly reason: FallbackReason;
}

// ── 掃描結果 ──
/** 成功解析且通過白名單的結果。 */
export interface ScanOk {
  readonly fallback: false;
  readonly value: string;
  readonly format: string;
}

/** start() 結果：成功（附相機串流）或 fallback。 */
export type StartResult = { readonly fallback: false; readonly stream: MediaStream } | FallbackState;

/** detect() 結果：成功解析、無結果（null）或 fallback。非白名單時改以丟 QrError 表示。 */
export type DetectOutcome = ScanOk | FallbackState | null;

// ── 白名單 ──
/** 預設白名單格式；僅接受 QR 與常見一維條碼。 */
export const DEFAULT_ALLOWED_FORMATS: readonly string[] = ['qr_code', 'code_128', 'ean_13'];

/**
 * 驗證格式是否在白名單；非白名單 → 丟 QR_FORMAT_REJECTED。
 * 即使底層偵測器被要求限制格式，仍在此做一次把關（belt-and-suspenders）。
 */
export function assertAllowedFormat(format: string, allowed: readonly string[] = DEFAULT_ALLOWED_FORMATS): void {
  if (!allowed.includes(format)) {
    throw new QrError(QR_ERROR.FORMAT_REJECTED, `格式不在白名單：${format}`);
  }
}

// ── BarcodeDetector 的最小介面（避免依賴尚未穩定的全域型別） ──
/** 單一偵測結果的最小形狀。 */
export interface DetectedBarcodeLike {
  readonly rawValue: string;
  readonly format: string;
}

/** BarcodeDetector 實例的最小介面。 */
export interface BarcodeDetectorInstance {
  detect(source: ImageBitmapSource): Promise<readonly DetectedBarcodeLike[]>;
}

/** BarcodeDetector 建構子的最小介面。 */
export interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): BarcodeDetectorInstance;
}

/** 取得相機串流的函式型別（預設走 navigator.mediaDevices.getUserMedia，可注入 mock）。 */
export type GetUserMediaFn = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

/** QrScanner 相依性；全部可注入，便於測試與平台差異。 */
export interface QrScannerDeps {
  /** 相機串流來源；省略時使用瀏覽器原生 getUserMedia。 */
  readonly getUserMedia?: GetUserMediaFn;
  /** BarcodeDetector 建構子；省略時解析全域 BarcodeDetector，缺則走 fallback。 */
  readonly barcodeDetector?: BarcodeDetectorConstructor | undefined;
  /** 允許的格式白名單；省略時使用 DEFAULT_ALLOWED_FORMATS。 */
  readonly allowedFormats?: readonly string[];
  /** 初始鏡頭；省略時使用 DEFAULT_FACING_MODE（後鏡頭）。 */
  readonly facingMode?: FacingMode;
}

// 從錯誤物件判斷 fallback 原因。
function classifyMediaError(err: unknown): FallbackReason {
  const name = typeof err === 'object' && err !== null ? (err as { name?: unknown }).name : undefined;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return 'permission_denied';
  }
  return 'camera_error';
}

// 預設相機來源：原生 getUserMedia；環境不支援時以可辨識錯誤 reject（交由呼叫端轉 fallback）。
function defaultGetUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
  const md: MediaDevices | undefined = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (md === undefined || typeof md.getUserMedia !== 'function') {
    return Promise.reject(new DOMException('getUserMedia 不可用', 'NotSupportedError'));
  }
  return md.getUserMedia(constraints);
}

// 解析全域 BarcodeDetector（Android Chrome 具備；其他平台可能缺）。
function resolveGlobalBarcodeDetector(): BarcodeDetectorConstructor | undefined {
  const g = globalThis as unknown as { BarcodeDetector?: BarcodeDetectorConstructor };
  return typeof g.BarcodeDetector === 'function' ? g.BarcodeDetector : undefined;
}

/**
 * QR 掃描核心：純邏輯、與 DOM 解耦。
 * - start()：開相機；BarcodeDetector 缺或權限被拒 → 回 fallback（不丟未捕捉例外）。
 * - detect(source)：對影像來源解析並驗證白名單；非白名單 → 丟 QR_FORMAT_REJECTED。
 * - setFacingMode()/toggleFacing()：切換前/後鏡頭。
 */
export class QrScanner {
  private currentFacing: FacingMode;
  private readonly allowedFormats: readonly string[];
  private readonly getUserMedia: GetUserMediaFn;
  private readonly barcodeDetector: BarcodeDetectorConstructor | undefined;
  private activeStream: MediaStream | null = null;

  public constructor(deps: QrScannerDeps = {}) {
    this.currentFacing = deps.facingMode ?? DEFAULT_FACING_MODE;
    this.allowedFormats = deps.allowedFormats ?? DEFAULT_ALLOWED_FORMATS;
    this.getUserMedia = deps.getUserMedia ?? defaultGetUserMedia;
    this.barcodeDetector =
      'barcodeDetector' in deps ? deps.barcodeDetector : resolveGlobalBarcodeDetector();
  }

  /** 目前鏡頭朝向。 */
  public get facingMode(): FacingMode {
    return this.currentFacing;
  }

  /** 是否具備原生 BarcodeDetector（否則只能走 fallback）。 */
  public get hasBarcodeDetector(): boolean {
    return this.barcodeDetector !== undefined;
  }

  /** 目前的相機串流（尚未 start 或已 stop 時為 null）。 */
  public get stream(): MediaStream | null {
    return this.activeStream;
  }

  /** 設定鏡頭朝向。 */
  public setFacingMode(mode: FacingMode): void {
    this.currentFacing = mode;
  }

  /** 切換前/後鏡頭並回傳切換後的值。 */
  public toggleFacing(): FacingMode {
    this.currentFacing = toggleFacingMode(this.currentFacing);
    return this.currentFacing;
  }

  /**
   * 開啟相機並取得串流。
   * 無 BarcodeDetector → fallback(no_barcode_detector)；
   * 權限被拒/相機錯誤 → fallback(permission_denied | camera_error)。
   * 任何情況都不丟未捕捉例外。
   */
  public async start(): Promise<StartResult> {
    if (this.barcodeDetector === undefined) {
      return { fallback: true, reason: 'no_barcode_detector' };
    }
    try {
      const stream = await this.getUserMedia({ video: { facingMode: this.currentFacing }, audio: false });
      this.activeStream = stream;
      return { fallback: false, stream };
    } catch (err) {
      return { fallback: true, reason: classifyMediaError(err) };
    }
  }

  /**
   * 對影像來源偵測條碼並驗證白名單。
   * 無 BarcodeDetector → fallback；無結果 → null；非白名單 → 丟 QR_FORMAT_REJECTED。
   */
  public async detect(source: ImageBitmapSource): Promise<DetectOutcome> {
    if (this.barcodeDetector === undefined) {
      return { fallback: true, reason: 'no_barcode_detector' };
    }
    const detector = new this.barcodeDetector({ formats: [...this.allowedFormats] });
    const results = await detector.detect(source);
    const first = results[0];
    if (first === undefined) {
      return null;
    }
    // 非白名單在此丟 QR_FORMAT_REJECTED（即便偵測器被限制格式亦再把關一次）。
    assertAllowedFormat(first.format, this.allowedFormats);
    return { fallback: false, value: first.rawValue, format: first.format };
  }

  /** 停止相機並釋放所有 track。 */
  public stop(): void {
    if (this.activeStream !== null) {
      for (const track of this.activeStream.getTracks()) {
        track.stop();
      }
      this.activeStream = null;
    }
  }
}
