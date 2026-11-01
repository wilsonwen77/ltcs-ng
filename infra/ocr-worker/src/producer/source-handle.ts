import { randomBytes } from 'node:crypto';
import { access, chmod, mkdir, open, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { constants as FS } from 'node:fs';
import { join, resolve } from 'node:path';
import type { OcrSource } from '../ocr-client';

/**
 * 本機 OCR【來源 handle】的產生/解析＋留存(retention)驗證（隱私邊界）。
 *
 * 設計原則（privacy-boundary）：
 *  - handle＝64 hex【隨機】不透明參照；**不由原文/影像內容導出、不含任何原文**。
 *  - 佇列/Redis 只會拿到 {kind:'local-file', handle, mimeType, bytes, expiresAt}（見 queue.ts safeJob），
 *    原始影像/全文【永不進入】descriptor，也永不進 Redis。
 *  - handle→真實檔路徑的對應存在【本機 registry sidecar】（`${dir}/${handle}.json`，mode 0600，dir 0700），
 *    內容僅 metadata（realPath/mimeType/bytes/expiresAt），**不含原文/影像位元組**。
 *  - 來源檔本身【不被複製、不被讀入】descriptor；只 stat 驗證存在/權限/大小。
 *  - fail-closed：produce 與 parse 任何無法證明「存在/權限/MIME/TTL」者一律擲錯、不回半套。
 *
 * ⚠️ 常數須與 queue.ts 的 safeJob 保持一致（MIME 白名單、7MB、15min TTL）；queue.ts 未匯出該集合，
 *    故此處重宣告並以測試鎖住一致性。變更白名單時兩處同步。
 */
export const SOURCE_MIME_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const);
export const MAX_SOURCE_BYTES = 7_000_000;
export const MAX_SOURCE_TTL_MS = 15 * 60 * 1000;
const HANDLE_RE = /^[a-f0-9]{64}$/;
const MIME_SET: ReadonlySet<string> = new Set(SOURCE_MIME_TYPES);

function isInsideRoot(root: string, candidate: string): boolean {
  // Windows realpath may expand an 8.3 path and has case-insensitive semantics.
  // Normalize only for the containment comparison; the sidecar keeps the
  // canonical path returned by realpath for deterministic consumption.
  const fold = process.platform === 'win32' ? (value: string) => value.toLowerCase() : (value: string) => value;
  const r = fold(resolve(root)).replace(/[\\/]$/, '');
  const c = fold(resolve(candidate));
  return c !== r && (c.startsWith(`${r}/`) || c.startsWith(`${r}\\`));
}

export class SourceHandleError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code} ${message}`);
    this.name = 'SourceHandleError';
  }
}

export type LocalFileSource = Extract<OcrSource, { kind: 'local-file' }>;

/** parse 回傳的解析結果：只含參照與 metadata，【絕不含原文/影像位元組】。 */
export interface ResolvedSource {
  readonly handle: string;
  readonly realPath: string;
  /** Stable consume path on Linux; backed by an open descriptor until close(). */
  readonly enginePath?: string;
  readonly close?: () => Promise<void>;
  readonly mimeType: string;
  readonly bytes: number;
  readonly expiresAt: string;
}

interface Sidecar {
  realPath: string;
  mimeType: string;
  bytes: number;
  expiresAt: string;
}

export interface ProduceOptions {
  mimeType: string;
  /** 留存期限（ms），須 >0 且 ≤ MAX_SOURCE_TTL_MS。預設 MAX_SOURCE_TTL_MS。 */
  ttlMs?: number;
  /** 注入時鐘（測試用）。 */
  now?: () => number;
}

export interface SourceHandleProducerOptions {
  /** Restrict registered files to the explicitly mounted OCR source volume. */
  sourceRoot?: string;
  /** Test hook for permission hardening. */
  chmod?: (path: string, mode: number) => Promise<void>;
}

/**
 * 本機來源 handle 產生器/解析器。綁定一個 registry 目錄（sidecar 存放處）。
 */
export class LocalSourceHandleProducer {
  private readonly registryDir: string;
  private readonly sourceRoot?: string;
  private readonly now: () => number;
  private readonly chmodFn: (path: string, mode: number) => Promise<void>;

  constructor(
    registryDir: string,
    now: () => number = () => Date.now(),
    opts: SourceHandleProducerOptions = {},
  ) {
    if (!registryDir) throw new SourceHandleError('LTCS-OCR-024', 'registry 目錄不可為空');
    this.registryDir = registryDir;
    this.sourceRoot = opts.sourceRoot ? resolve(opts.sourceRoot) : undefined;
    this.now = now;
    this.chmodFn = opts.chmod ?? chmod; // 可注入（測試 chmod 失敗注入）；預設 node:fs/promises chmod
  }

  private sidecarPath(handle: string): string {
    return join(this.registryDir, `${handle}.json`);
  }

  /**
   * 為一個【本機來源檔】產生短效 handle descriptor。
   * fail-closed：來源檔不存在/不可讀/非一般檔/MIME 不允許/大小無效/TTL 無效 → 擲錯、不產 handle。
   * 回傳 descriptor【不含原文】；另寫 registry sidecar（僅 metadata）。
   */
  async produce(realPath: string, opts: ProduceOptions): Promise<LocalFileSource> {
    if (!realPath || typeof realPath !== 'string') throw new SourceHandleError('LTCS-OCR-020', '來源路徑無效');
    if (!MIME_SET.has(opts.mimeType)) throw new SourceHandleError('LTCS-OCR-021', `MIME 不允許：${opts.mimeType}`);
    const ttlMs = opts.ttlMs ?? MAX_SOURCE_TTL_MS;
    if (!Number.isInteger(ttlMs) || ttlMs <= 0 || ttlMs > MAX_SOURCE_TTL_MS) {
      throw new SourceHandleError('LTCS-OCR-023', `TTL 無效（需 1..${MAX_SOURCE_TTL_MS} ms）`);
    }
    const clock = opts.now ?? this.now;

    const resolvedPath = resolve(realPath);
    if (this.sourceRoot && !isInsideRoot(this.sourceRoot, resolvedPath)) {
      throw new SourceHandleError('LTCS-OCR-027', `來源不在 OCR_SOURCE_ROOT 內：${realPath}`);
    }

    // 證明來源檔存在、可讀、為一般檔（fail-closed）。只 stat/access，不讀內容。
    let info;
    let canonicalPath: string;
    try {
      canonicalPath = await realpath(resolvedPath);
      info = await stat(canonicalPath);
    } catch {
      throw new SourceHandleError('LTCS-OCR-020', `來源檔不存在：${resolvedPath}`);
    }
    if (this.sourceRoot) {
      const canonicalRoot = await realpath(this.sourceRoot).catch(() => this.sourceRoot!);
      if (!isInsideRoot(canonicalRoot, canonicalPath)) {
        throw new SourceHandleError('LTCS-OCR-027', `來源 symlink 不在 OCR_SOURCE_ROOT 內：${realPath}`);
      }
    }
    if (!info.isFile()) throw new SourceHandleError('LTCS-OCR-020', `來源非一般檔：${canonicalPath}`);
    try {
      await access(canonicalPath, FS.R_OK);
    } catch {
      throw new SourceHandleError('LTCS-OCR-020', `來源檔不可讀（權限）：${canonicalPath}`);
    }
    const bytes = info.size;
    if (!Number.isInteger(bytes) || bytes <= 0 || bytes > MAX_SOURCE_BYTES) {
      throw new SourceHandleError('LTCS-OCR-022', `檔案大小無效（${bytes}；需 1..${MAX_SOURCE_BYTES}）`);
    }

    const expiresAt = new Date(clock() + ttlMs).toISOString();
    // 64 hex【隨機】handle：與內容無關聯＝無法由 handle 反推原文。
    const handle = randomBytes(32).toString('hex');

    // Persist the path that passed the canonical root check.  Keeping the
    // caller-supplied alias here would let a later symlink/junction swap split
    // validation from the path consumed by the OCR engine.
    const sidecar: Sidecar = { realPath: canonicalPath, mimeType: opts.mimeType, bytes, expiresAt };
    try {
      await mkdir(this.registryDir, { recursive: true, mode: 0o700 });
      const p = this.sidecarPath(handle);
      // sidecar 僅 metadata；不寫任何來源內容。
      await writeFile(p, JSON.stringify(sidecar), { mode: 0o600 });
      // 強制收緊既存目錄/檔權限（mkdir/writeFile 的 mode 對既存不保證，Codex Major 3）。
      // chmod 失敗【不吞】→轉 LTCS-OCR-026 fail-closed（Codex r2：原本空 catch 吞掉失敗＝假成功）。
      // ⚠️ 平台誠實：POSIX 主機 chmod 真正落實 0700/0600；Windows 的 chmod 僅映射唯讀位、【不落實】POSIX 權限，
      //    故 Windows 部署的機密性須由【受保護的 registry 父目錄 / NTFS ACL】於部署層保證（殘留，非本模組 code 可跨平台落實）。
      await this.chmodFn(this.registryDir, 0o700);
      await this.chmodFn(p, 0o600);
    } catch (e) {
      // fs/chmod 錯誤一律包成帶 code 的 SourceHandleError（不拋原生 Error、不吞 chmod 失敗）。
      throw new SourceHandleError('LTCS-OCR-026', `registry 寫入/權限收緊失敗：${e instanceof Error ? e.message : String(e)}`);
    }

    return { kind: 'local-file', mimeType: opts.mimeType, handle, bytes, expiresAt };
  }

  /**
   * 解析 handle 並【重新驗證】來源可用性（消費時點）：handle 格式、sidecar 存在、來源檔仍存在/一般檔、
   * MIME 仍在白名單、未過 TTL。fail-closed：任一不符擲錯（過期/來源消失者順手清 sidecar）。
   * 回傳【不含原文】的 metadata（含 realPath 參照，供 worker 自行讀檔）。
   */
  async parse(handle: string): Promise<ResolvedSource> {
    if (typeof handle !== 'string' || !HANDLE_RE.test(handle)) {
      throw new SourceHandleError('LTCS-OCR-024', 'handle 格式無效（需 64 hex）');
    }
    let sidecar: Sidecar;
    try {
      sidecar = JSON.parse(await readFile(this.sidecarPath(handle), 'utf8')) as Sidecar;
    } catch {
      throw new SourceHandleError('LTCS-OCR-024', '未知 handle（registry 無對應）');
    }
    if (!sidecar || typeof sidecar.realPath !== 'string' || typeof sidecar.mimeType !== 'string' || typeof sidecar.bytes !== 'number' || typeof sidecar.expiresAt !== 'string') {
      throw new SourceHandleError('LTCS-OCR-024', 'registry sidecar 損毀');
    }
    // 先驗 TTL/retention：過期或【超過 15min 上限（竄改成遠未來）】皆 fail-closed 並清（Codex Major 2）。
    const expires = Date.parse(sidecar.expiresAt);
    const nowMs = this.now();
    if (!Number.isFinite(expires) || nowMs >= expires || expires > nowMs + MAX_SOURCE_TTL_MS) {
      await rm(this.sidecarPath(handle), { force: true });
      throw new SourceHandleError('LTCS-OCR-025', '來源 handle 已過期或 retention 期限無效（超 15min 上限）');
    }
    if (!MIME_SET.has(sidecar.mimeType)) throw new SourceHandleError('LTCS-OCR-021', `MIME 不允許：${sidecar.mimeType}`);
    if (!Number.isInteger(sidecar.bytes) || sidecar.bytes <= 0 || sidecar.bytes > MAX_SOURCE_BYTES) {
      throw new SourceHandleError('LTCS-OCR-022', `檔案大小無效（${sidecar.bytes}）`);
    }
    // 重新證明來源檔仍存在、為一般檔、仍可讀、且大小未變（消費時點可能被刪/換空檔/換超大/改權限，Codex Major 1）。
    let info;
    let canonicalPath: string;
    try {
      canonicalPath = await realpath(sidecar.realPath);
      info = await stat(canonicalPath);
    } catch {
      await rm(this.sidecarPath(handle), { force: true });
      throw new SourceHandleError('LTCS-OCR-020', `來源檔已不存在：${sidecar.realPath}`);
    }
    const canonicalRoot = this.sourceRoot ? await realpath(this.sourceRoot).catch(() => this.sourceRoot!) : undefined;
    if (canonicalRoot && !isInsideRoot(canonicalRoot, canonicalPath)) {
      await rm(this.sidecarPath(handle), { force: true });
      throw new SourceHandleError('LTCS-OCR-027', '來源 symlink 已離開 OCR_SOURCE_ROOT');
    }
    if (!info.isFile()) throw new SourceHandleError('LTCS-OCR-020', `來源非一般檔：${sidecar.realPath}`);
    try {
      await access(canonicalPath, FS.R_OK);
    } catch {
      throw new SourceHandleError('LTCS-OCR-020', `來源檔不可讀（權限）：${sidecar.realPath}`);
    }
    // 實際大小須仍在 1..7MB 且與 sidecar 記錄一致（偵測來源被替換）。
    if (!Number.isInteger(info.size) || info.size <= 0 || info.size > MAX_SOURCE_BYTES) {
      throw new SourceHandleError('LTCS-OCR-022', `來源實際大小無效（${info.size}）`);
    }
    if (info.size !== sidecar.bytes) {
      throw new SourceHandleError('LTCS-OCR-022', `來源大小已變動（${info.size} ≠ 登記 ${sidecar.bytes}）＝來源被替換`);
    }
    // Bind consumption to the verified inode on Linux.  O_NOFOLLOW rejects a
    // final symlink introduced between realpath() and open(); /proc/self/fd
    // keeps the opened file stable while the OCR engine reads it.
    let file;
    let snapshotPath: string | undefined;
    try {
      const noFollow = (FS as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
      file = await open(canonicalPath, FS.O_RDONLY | noFollow);
      const opened = await file.stat();
      // The path was stat'ed before open(). Require the descriptor to be the
      // exact same filesystem object, not merely a same-size regular file.
      const sameIdentity = String(opened.dev) === String(info.dev) && String(opened.ino) === String(info.ino);
      if (!opened.isFile() || opened.size !== sidecar.bytes || !sameIdentity) throw new Error('opened source changed');

      if (process.platform === 'win32') {
        // Windows has no portable Node API for passing an open handle to
        // Tesseract. Make a private snapshot from the already-validated open
        // handle, then consume only that snapshot; never fall back to the
        // replaceable source path. The snapshot is removed by close().
        snapshotPath = this.sidecarPath(handle).replace(/\.json$/, '.ocr');
        await writeFile(snapshotPath, await file.readFile(), { mode: 0o600, flag: 'wx' });
      }
    } catch (e) {
      if (file) await file.close().catch(() => undefined);
      if (snapshotPath) await rm(snapshotPath, { force: true }).catch(() => undefined);
      throw new SourceHandleError('LTCS-OCR-022', `來源檔在消費前變動：${e instanceof Error ? e.message : String(e)}`);
    }
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await file!.close().catch(() => undefined);
      if (snapshotPath) await rm(snapshotPath, { force: true });
    };
    return {
      handle, realPath: canonicalPath,
      enginePath: snapshotPath ?? `/proc/self/fd/${file!.fd}`,
      close, mimeType: sidecar.mimeType, bytes: sidecar.bytes, expiresAt: sidecar.expiresAt,
    };
  }

  /** 留存清理：刪除所有已過期（或損毀）的 sidecar。回移除數。 */
  async purgeExpired(now = this.now()): Promise<number> {
    let removed = 0;
    await mkdir(this.registryDir, { recursive: true, mode: 0o700 });
    for (const name of await readdir(this.registryDir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const p = join(this.registryDir, name);
      let removable = false;
      try {
        const sc = JSON.parse(await readFile(p, 'utf8')) as Sidecar;
        // 結構損毀（缺必要欄位）也視為可清（Codex Major 2：不能只看日期合法）。
        const structOk = sc && typeof sc.realPath === 'string' && typeof sc.mimeType === 'string' && typeof sc.bytes === 'number' && typeof sc.expiresAt === 'string';
        const expires = Date.parse(sc?.expiresAt ?? '');
        // 過期、日期非法、或超過 15min 上限（竄改遠未來）→ 清。
        removable = !structOk || !Number.isFinite(expires) || now >= expires || expires > now + MAX_SOURCE_TTL_MS;
      } catch {
        removable = true; // 損毀 sidecar 一併清除
      }
      if (removable) {
        await rm(p, { force: true });
        removed += 1;
      }
    }
    return removed;
  }
}
