import { Injectable } from '@nestjs/common';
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
 *   - 遮罩（未授權/匯出）→ { url:<X>, valueString:<maskTag> }，移除子 extension（匯出不暴露明文、免解密）。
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

/**
 * 讀路徑每欄位授權回呼：回 true 才解密、否則遮罩。
 * 🔑 F4 接線契約（控制 session 讀路徑遵守）：authorize 必綁 `authorizeUnmask(ctx, { patient: <資源所屬住民>, field })`
 *   ——① 必帶「資源實際所屬住民」（不得省略）② 回傳即驅動「解密 or 遮罩」（遮罩為預設、解密為例外）
 *   ③ authorizeUnmask 內含稽核，故每欄位解密判定都留痕；禁止旁路 isAssigned 自理布林。
 */
export type FieldAuthorizer = (field: string) => boolean;

type Ext = Record<string, unknown>;

@Injectable()
export class EncryptTransformService {
  constructor(private readonly crypto: FieldCryptoService) {}

  /** ingest：就地把 policy 命中的 extension.valueString 換成密文複合 extension（+盲索引）。冪等。 */
  encryptResourcePii(resource: unknown, policy: PiiFieldPolicy): void {
    const byUrl = this.indexPolicy(policy);
    for (const ext of this.collectExtensions(resource, byUrl)) {
      const entry = byUrl.get(ext.url as string);
      if (!entry) continue;
      if (this.isEncrypted(ext)) continue; // 冪等：已加密略過
      if (typeof ext.valueString !== 'string') continue; // 無明文可加密
      this.encode(ext, entry);
    }
  }

  /** read：就地解密——每欄位問 authorize；授權→還原 valueString、未授權→遮罩。遮罩為預設。 */
  decryptResourcePii(resource: unknown, policy: PiiFieldPolicy, authorize: FieldAuthorizer): void {
    const byUrl = this.indexPolicy(policy);
    for (const ext of this.collectExtensions(resource, byUrl)) {
      const entry = byUrl.get(ext.url as string);
      if (!entry || !this.isEncrypted(ext)) continue;
      if (authorize(entry.field)) {
        const plain = this.crypto.decrypt(this.decodeEnvelope(ext));
        this.setPlain(ext, plain);
      } else {
        this.setMask(ext, entry);
      }
    }
  }

  /** export/log：就地遮罩（不解密、直接以 maskTag 取代密文）——匯出不暴露明文。 */
  maskResourcePii(resource: unknown, policy: PiiFieldPolicy): void {
    const byUrl = this.indexPolicy(policy);
    for (const ext of this.collectExtensions(resource, byUrl)) {
      const entry = byUrl.get(ext.url as string);
      if (!entry || !this.isEncrypted(ext)) continue;
      this.setMask(ext, entry);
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

  private setPlain(ext: Ext, plain: string): void {
    delete ext.extension;
    ext.valueString = plain;
  }

  private setMask(ext: Ext, entry: PiiFieldPolicyEntry): void {
    delete ext.extension;
    ext.valueString = entry.maskTag ?? DEFAULT_MASK_TAG;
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

  /** 遞迴蒐集 resource 內所有 url 命中 policy 的 extension 物件（就地參照，供後續原地改寫）。 */
  private collectExtensions(resource: unknown, byUrl: Map<string, PiiFieldPolicyEntry>): Ext[] {
    const out: Ext[] = [];
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      const obj = node as Ext;
      if (typeof obj.url === 'string' && byUrl.has(obj.url)) out.push(obj);
      for (const v of Object.values(obj)) {
        if (v && typeof v === 'object') walk(v);
      }
    };
    walk(resource);
    return out;
  }
}
