import { BadRequestException, Injectable } from '@nestjs/common';
import { FieldCryptoService, FieldEnvelope } from './field-crypto.service';

/**
 * 🔴 CR-18 Round 2.2：PII 欄位加密/解密/遮罩 transform（建在 FieldCryptoService 上）。
 *
 * 設計依據：docs/design/CR-18-deid-architecture-turn.md §1/§4（過目定稿）。
 * 分工（控制 session 2026-11-19 裁示）：
 *   - 寫入加密（ingest）＝本線於 write-pipeline 就近呼叫 encryptResourcePii（R2.3）。
 *   - 讀路徑解密閘＋匯出遮罩＝控制 session 於 fhir controller enforce/$export 接線；
 *     本服務只提供「純 transform（可純單元驗）」，不自接 fhir 讀路徑。
 *
 * ⚠️ 就地 mutate 警告（對抗審 F2）：encryptResourcePii／decryptResourcePii／maskResourcePii
 *    **三方法皆就地改寫傳入物件**。呼叫端（讀路徑/匯出）**必須先 deep clone 再傳入**，
 *    絕不可在「持久化實體／快取物件」上直接呼叫——否則會把密文回寫成明文、或毀損快取。
 *
 * ───────────────────────────────────────────────────────────────────────────
 * 🔑 FHIR 儲存表示法規格（控制 session 讀路徑接線據此；本輪正式定稿）：
 *   一個「承載 PII 的 extension」原為  { url: <X>, valueString: <明文> }。
 *   加密後就地換成「複合 extension」（無 value[x]、改掛子 extension；FHIR R4 合法）：
 *     {
 *       url: <X>,                       // 原 url 不變（讀路徑仍以原 url 定位欄位）
 *       extension: [
 *         { url: 'ciphertext', valueString: <base64> },
 *         { url: 'iv',         valueString: <base64> },
 *         { url: 'authTag',    valueString: <base64> },
 *         { url: 'keyId',      valueString: <keyId>  },
 *         { url: 'alg',        valueString: 'AES-256-GCM' },
 *         { url: 'blindIndex', valueString: <hex> }   // 選配：policy.blindIndex 時才有（可查、單向）
 *       ]
 *     }
 *   - 偵測「已加密」＝該 extension 無 valueString、且子 extension 含 url 'ciphertext' 與 'alg'。
 *   - 盲索引查詢：讀路徑以子 extension 'blindIndex'.valueString 做等值比對（身分證可查、原值仍加密）。
 *   - 解密（授權）→ 還原 { url:<X>, valueString:<明文> }，移除子 extension。
 *   - 遮罩（未授權/匯出）→ { url:<X>, valueString:<maskTag> }，移除子 extension。
 *     🔴 F1：遮罩「命中即遮、不以已加密為前提」——policy 命中欄位無論加密或明文一律遮（最後防線）。
 * ───────────────────────────────────────────────────────────────────────────
 *
 * 🔴 紅線：本服務不含金鑰管理（委 FieldCryptoService，正式 KMS 留 seam）；不碰讀路徑/匯出接線。
 */

/** 複合 extension 內的子 url（FHIR 慣例相對 url）。 */
const SUB_CIPHERTEXT = 'ciphertext';
const SUB_IV = 'iv';
const SUB_AUTHTAG = 'authTag';
const SUB_KEYID = 'keyId';
const SUB_ALG = 'alg';
const SUB_BLIND_INDEX = 'blindIndex';

const DEFAULT_MASK_TAG = '[REDACTED]';
/** 遞迴深度上限（FHIR 資源遠不及此；防惡意深巢狀爆堆疊）。 */
const MAX_WALK_DEPTH = 64;

export interface PiiFieldPolicyEntry {
  /** 承載 PII 的 extension url（其 valueString 為明文）。 */
  extUrl: string;
  /** 稽核/授權用欄位標籤（如 'national-id'）。 */
  field: string;
  /** 是否產生盲索引（可查，如身分證）。 */
  blindIndex?: boolean;
  /** 遮罩替代值（匯出/未授權；預設 [REDACTED]，身分證建議 [REDACTED-ID]）。 */
  maskTag?: string;
}

export type PiiFieldPolicy = PiiFieldPolicyEntry[];

/** 授權回呼參數（對抗審 F3：攜帶「該欄位所屬資源」供逐住民綁定）。 */
export interface FieldAuthorizeArgs {
  field: string;
  /** 該 PII extension 最近所屬的 FHIR resource（有 resourceType 的上層物件）；供讀路徑取住民。 */
  ownerResource: unknown;
}

/**
 * 讀路徑每欄位授權回呼：回 true 才解密、否則遮罩。
 * 🔑 F3/F4 接線契約（控制 session 讀路徑遵守）：
 *   - authorize 必綁 `authorizeUnmask(ctx, { patient: <ownerResource 的住民>, field })`——逐資源帶住民。
 *   - 回傳即驅動「解密 or 遮罩」（遮罩為預設、解密為例外）；authorizeUnmask 內含稽核，禁旁路 isAssigned。
 *   - 🔴 F4：本服務對 authorize「兜底總函式」——回呼擲例外一律視為「不授權→遮罩」，呼叫端亦應保證不拋。
 */
export type FieldAuthorizer = (args: FieldAuthorizeArgs) => boolean;

type Ext = Record<string, unknown>;
interface Match {
  ext: Ext;
  /** 該 ext 最近所屬 resource（供授權帶住民）。 */
  owner: unknown;
}

@Injectable()
export class EncryptTransformService {
  constructor(private readonly crypto: FieldCryptoService) {}

  /**
   * 🔴 F5（對抗審）：ingest 清洗——加密前只信「服務自產信封」。
   * 客端若在 policy-url extension 送「複合/加密形」（無 valueString，卻掛子 extension）→ 不可信、拒（400）。
   * 杜絕「送假 ciphertext/alg 佔位 → encryptResourcePii 誤判已加密而 skip → 真內容未加密落地」。
   * 正當客端一律送明文 { url:<X>, valueString:<明文> }，由伺服器加密。
   */
  assertNoClientEnvelope(resource: unknown, policy: PiiFieldPolicy): void {
    const byUrl = this.indexPolicy(policy);
    for (const { ext } of this.collectMatches(resource, byUrl)) {
      if (!byUrl.has(ext.url as string)) continue;
      if (ext.valueString === undefined && Array.isArray(ext.extension)) {
        throw new BadRequestException({
          code: 'LTCS-PII-400-CLIENT-ENVELOPE',
          message: `PII 欄位 ${String(ext.url)} 不得由客端送複合/加密形；請送明文 valueString 由伺服器加密`,
        });
      }
    }
  }

  /** ingest：就地把 policy 命中的 extension.valueString 換成密文複合 extension（+盲索引）。冪等。 */
  encryptResourcePii(resource: unknown, policy: PiiFieldPolicy): void {
    const byUrl = this.indexPolicy(policy);
    for (const { ext } of this.collectMatches(resource, byUrl)) {
      const entry = byUrl.get(ext.url as string);
      if (!entry) continue;
      if (this.isEncrypted(ext)) continue; // 冪等：已加密略過
      if (typeof ext.valueString !== 'string') continue; // 無明文可加密
      this.encode(ext, entry);
    }
  }

  /**
   * read：就地解密——每欄位帶 ownerResource 問 authorize；授權→還原 valueString、未授權→遮罩。
   * 🔴 F4：先「全部判定（含解密到暫存）」、再「一次性套用」——杜絕迴圈中途拋例外留下半解密物件；
   *   authorize 以兜底總函式包裹（擲例外→不授權→遮罩）。整合破壞（竄改 ciphertext/iv/authTag）→
   *   解密於「判定階段」拋出（此時尚未套用任何欄位）→ 資源原封不動（fail-closed、無半解密、無明文外洩）。
   */
  decryptResourcePii(resource: unknown, policy: PiiFieldPolicy, authorize: FieldAuthorizer): void {
    const byUrl = this.indexPolicy(policy);
    const matches = this.collectMatches(resource, byUrl).filter((m) => this.isEncrypted(m.ext));
    const plan: Array<{ ext: Ext; valueString: string }> = [];
    for (const { ext, owner } of matches) {
      const entry = byUrl.get(ext.url as string)!;
      const allowed = this.safeAuthorize(authorize, { field: entry.field, ownerResource: owner });
      const value = allowed
        ? this.crypto.decrypt(this.decodeEnvelope(ext)) // 竄改→此處拋（套用前，無半解密）
        : (entry.maskTag ?? DEFAULT_MASK_TAG);
      plan.push({ ext, valueString: value });
    }
    for (const p of plan) this.setValue(p.ext, p.valueString);
  }

  /**
   * export/log：就地遮罩。🔴 F1：policy 命中欄位「無論加密或明文一律遮」（不解密、不以已加密為前提）——
   * 匯出不暴露明文、且涵蓋「加密旗標關/漏加密/既有未加密」殘留明文。
   */
  maskResourcePii(resource: unknown, policy: PiiFieldPolicy): void {
    const byUrl = this.indexPolicy(policy);
    for (const { ext } of this.collectMatches(resource, byUrl)) {
      const entry = byUrl.get(ext.url as string);
      if (!entry) continue;
      this.setValue(ext, entry.maskTag ?? DEFAULT_MASK_TAG);
    }
  }

  /** 是否為本服務產出的「已加密」複合 extension。 */
  isEncrypted(ext: Ext): boolean {
    if (ext.valueString !== undefined) return false;
    const subs = ext.extension;
    if (!Array.isArray(subs)) return false;
    const urls = new Set(subs.filter((s) => s && typeof s === 'object').map((s) => (s as Ext).url));
    return urls.has(SUB_CIPHERTEXT) && urls.has(SUB_ALG);
  }

  /** 取盲索引值（供讀路徑等值查詢）；無則 undefined。 */
  blindIndexOf(ext: Ext): string | undefined {
    const v = this.subValue(ext, SUB_BLIND_INDEX);
    return typeof v === 'string' ? v : undefined;
  }

  /** 🔴 F4：兜底總函式——authorize 擲例外一律當「不授權」（不確定→遮罩）。 */
  private safeAuthorize(authorize: FieldAuthorizer, args: FieldAuthorizeArgs): boolean {
    try {
      return authorize(args) === true;
    } catch {
      return false;
    }
  }

  private encode(ext: Ext, entry: PiiFieldPolicyEntry): void {
    const plain = ext.valueString as string;
    const env = this.crypto.encrypt(plain);
    const subs: Ext[] = [
      { url: SUB_CIPHERTEXT, valueString: env.ciphertext },
      { url: SUB_IV, valueString: env.iv },
      { url: SUB_AUTHTAG, valueString: env.authTag },
      { url: SUB_KEYID, valueString: env.keyId },
      { url: SUB_ALG, valueString: env.alg },
    ];
    if (entry.blindIndex) subs.push({ url: SUB_BLIND_INDEX, valueString: this.crypto.blindIndex(plain) });
    delete ext.valueString;
    ext.extension = subs;
  }

  private decodeEnvelope(ext: Ext): FieldEnvelope {
    return {
      ciphertext: String(this.subValue(ext, SUB_CIPHERTEXT) ?? ''),
      iv: String(this.subValue(ext, SUB_IV) ?? ''),
      authTag: String(this.subValue(ext, SUB_AUTHTAG) ?? ''),
      keyId: String(this.subValue(ext, SUB_KEYID) ?? ''),
      alg: String(this.subValue(ext, SUB_ALG) ?? ''),
    };
  }

  /** 就地把 ext 設為單一明文/遮罩值（移除任何子 extension 信封）。 */
  private setValue(ext: Ext, valueString: string): void {
    delete ext.extension;
    ext.valueString = valueString;
  }

  private subValue(ext: Ext, subUrl: string): unknown {
    const subs = ext.extension;
    if (!Array.isArray(subs)) return undefined;
    const hit = subs.find((s) => s && typeof s === 'object' && (s as Ext).url === subUrl);
    return hit ? (hit as Ext).valueString : undefined;
  }

  private indexPolicy(policy: PiiFieldPolicy): Map<string, PiiFieldPolicyEntry> {
    const m = new Map<string, PiiFieldPolicyEntry>();
    for (const e of policy) m.set(e.extUrl, e);
    return m;
  }

  /**
   * 遞迴蒐集 resource 內所有 url 命中 policy 的 extension（就地參照＋最近所屬 resource）。
   * 🔴 F6：命中節點 push 後不再遞迴進其子樹（return）；WeakSet 防環、深度上限防爆堆疊。
   */
  private collectMatches(resource: unknown, byUrl: Map<string, PiiFieldPolicyEntry>): Match[] {
    const out: Match[] = [];
    const visited = new WeakSet<object>();
    const walk = (node: unknown, owner: unknown, depth: number): void => {
      if (!node || typeof node !== 'object' || depth > MAX_WALK_DEPTH) return;
      if (visited.has(node as object)) return;
      visited.add(node as object);
      if (Array.isArray(node)) {
        node.forEach((n) => walk(n, owner, depth + 1));
        return;
      }
      const obj = node as Ext;
      const curOwner = typeof obj.resourceType === 'string' ? obj : owner;
      if (typeof obj.url === 'string' && byUrl.has(obj.url)) {
        out.push({ ext: obj, owner: curOwner });
        return; // 命中後不遞迴進子樹（含密文子 ext）
      }
      for (const v of Object.values(obj)) {
        if (v && typeof v === 'object') walk(v, curOwner, depth + 1);
      }
    };
    walk(resource, undefined, 0);
    return out;
  }
}
