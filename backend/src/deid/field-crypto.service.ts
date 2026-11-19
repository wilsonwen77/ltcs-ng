import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'crypto';

/**
 * 🔴 CR-18 欄位級加密原語（Round 1 地基；後續讀/寫路徑、intake、匯出層依此建）。
 *
 * 設計依據：docs/design/CR-18-deid-architecture-turn.md @8cc65eb（Wilson 乙＋丙＋兩修正）。
 * 轉向核心：正式主檔「保留」原值全 PII，但以欄位級 AES-256-GCM 加密落地；去識別改掛匯出/日誌層。
 *
 * 本服務只負責加密原語（不含存取控管／讀路徑解密閘／intake 連動——各為後續輪）：
 * - encrypt/decrypt：AES-256-GCM（authenticated encryption）→ 密文信封 {ciphertext,iv,authTag,keyId,alg}。
 *   GCM 的 authTag 同時給機密性＋完整性：竄改 ciphertext/iv/authTag 任一 → 解密驗證失敗 → 拋（§6 mutation）。
 * - blindIndex（Wilson 修正①）：deterministic HMAC-SHA256 → hex。同原值→同索引（可供 FHIR search param 查）、
 *   單向不可反推、且用「與資料金鑰分離」的盲索引金鑰（域分離派生或獨立 env）。
 *
 * 金鑰與 envelope：
 * - dev 金鑰來源＝env（比照既有 DEID_SALT：啟用但缺 KEK → fail-closed 拒啟動）。
 * - keyId 掛在信封上支援輪替：舊 keyId 的資料仍以舊 DEK 解；換 KMS/輪替只換 KeyProvider、免重加密全庫。
 * - 🔴 正式 KMS（AWS KMS/Vault）＋金鑰輪替＝紅線、本階段不實作、列殘留：
 *   只做「KeyProvider 介面抽象＋dev 對稱金鑰」，正式 provider 於同一 seam（dek()/blindIndexKey()）接 KMS unwrap。
 */

export const FIELD_CRYPTO_ALG = 'AES-256-GCM';
/** dev 目前金鑰代號；輪替時改發新 keyId（舊資料仍以信封上的舊 keyId 解）。 */
export const FIELD_CRYPTO_CURRENT_KEY_ID = 'dev-1';

/** PII 欄位落地用的密文信封（取代原欄位明文值）。 */
export interface FieldEnvelope {
  /** base64 密文。 */
  ciphertext: string;
  /** base64 的 12-byte GCM nonce（每次加密隨機）。 */
  iv: string;
  /** base64 的 16-byte GCM 驗證標籤（竄改即驗證失敗）。 */
  authTag: string;
  /** 金鑰代號（支援輪替）。 */
  keyId: string;
  /** 演算法識別（固定 AES-256-GCM）。 */
  alg: string;
}

export interface FieldCryptoConfig {
  /** 是否啟用欄位級加密（預設 true，fail-safe；缺金鑰則 fail-closed 拒啟動）。 */
  enabled: boolean;
  /** 主金鑰 KEK（base64，解碼後需 >=32 bytes）。啟用時「必填」。dev 來源＝env，比照 DEID_SALT。 */
  kek: string;
  /** 盲索引金鑰（base64，可選）；未設則由 KEK 以 HKDF 域分離派生（與 DEK 分離）。 */
  blindIndexKey?: string;
}

/**
 * dev 金鑰 config 載入（自包在 deid 域；不改共享 backend/src/config/configuration.ts——
 * 該檔不在本 CR 寫碼域。正式接線時由控制 session 統一窗口決定是否併入 central config）。
 */
export function loadFieldCryptoConfig(env: NodeJS.ProcessEnv = process.env): FieldCryptoConfig {
  return {
    enabled: env.LTCS_FIELD_ENCRYPTION_ENABLED !== 'false',
    kek: (env.LTCS_FIELD_KEK ?? '').trim(),
    blindIndexKey: (env.LTCS_FIELD_BLIND_INDEX_KEY ?? '').trim() || undefined,
  };
}

/**
 * 金鑰供給 seam：dev＝由 KEK 以 HKDF 域分離派生「穩定」DEK（跨程序穩定、免持久化，
 * 故 encrypt/decrypt 在不同 app 實例間可互通，blindIndex 亦跨重啟一致＝可查）。
 * 🔴 正式環境改在此 seam 向 KMS unwrap「KEK 包裹的 DEK」；本服務上層邏輯不變。
 */
export interface FieldKeyProvider {
  currentKeyId(): string;
  /** 指定 keyId 的 32-byte 資料金鑰（DEK）。 */
  dek(keyId: string): Buffer;
  /** 盲索引 HMAC 金鑰（與 DEK 分離）。 */
  blindIndexKey(): Buffer;
}

function decodeKey(s: string): Buffer {
  return Buffer.from(s, 'base64');
}

class DevKeyProvider implements FieldKeyProvider {
  private readonly kek: Buffer;
  private readonly bik: Buffer;

  constructor(config: FieldCryptoConfig) {
    const kek = decodeKey(config.kek);
    if (kek.length < 32) {
      throw new Error('[field-crypto] LTCS_FIELD_KEK 解碼後需 >=32 bytes（base64）：fail-closed');
    }
    this.kek = kek;
    // 盲索引金鑰與 DEK 分離：優先獨立 env；否則以 HKDF 不同 info 做密碼學域分離（獨立金鑰）。
    this.bik = config.blindIndexKey
      ? decodeKey(config.blindIndexKey)
      : Buffer.from(hkdfSync('sha256', this.kek, Buffer.alloc(0), 'ltcs-cr18-blind-index/v1', 32));
    if (this.bik.length < 32) {
      throw new Error('[field-crypto] LTCS_FIELD_BLIND_INDEX_KEY 解碼後需 >=32 bytes（base64）：fail-closed');
    }
  }

  currentKeyId(): string {
    return FIELD_CRYPTO_CURRENT_KEY_ID;
  }

  dek(keyId: string): Buffer {
    // dev：以 keyId 為 HKDF info 域分離派生穩定 DEK。
    // 🔴 正式：改向 KMS unwrap「KEK 包裹的 DEK（以 keyId 定位）」。
    return Buffer.from(hkdfSync('sha256', this.kek, Buffer.alloc(0), `ltcs-cr18-dek/${keyId}`, 32));
  }

  blindIndexKey(): Buffer {
    return this.bik;
  }
}

@Injectable()
export class FieldCryptoService {
  private readonly provider?: FieldKeyProvider;

  constructor(private readonly config: FieldCryptoConfig) {
    // fail-closed（A2）：啟用但缺 KEK → 拒啟動，杜絕「加密靜默失效→PII 明文落地」。
    if (config.enabled) {
      if (!config.kek) {
        throw new Error('[field-crypto] 欄位級加密已啟用但 LTCS_FIELD_KEK 為空：fail-closed 拒啟動');
      }
      this.provider = new DevKeyProvider(config);
    }
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  /** 加密單一 PII 字串 → 密文信封。 */
  encrypt(plaintext: string): FieldEnvelope {
    const provider = this.requireProvider();
    const keyId = provider.currentKeyId();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', provider.dek(keyId), iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      ciphertext: ciphertext.toString('base64'),
      iv: iv.toString('base64'),
      authTag: cipher.getAuthTag().toString('base64'),
      keyId,
      alg: FIELD_CRYPTO_ALG,
    };
  }

  /**
   * 解密信封 → 原值。竄改 ciphertext/iv/authTag 任一，或以非對應 keyId/金鑰 → GCM 驗證失敗 → 拋（拒）。
   */
  decrypt(envelope: FieldEnvelope): string {
    const provider = this.requireProvider();
    if (!this.isEnvelope(envelope)) {
      throw new Error('[field-crypto] 不是有效的密文信封');
    }
    const decipher = createDecipheriv('aes-256-gcm', provider.dek(envelope.keyId), Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }

  /**
   * 盲索引（Wilson 修正①）：deterministic HMAC-SHA256(blindIndexKey, value) → hex（64 字）。
   * 同原值→同索引（可供等值查詢）；單向（HMAC 不可反推原值）；金鑰與 DEK 分離。
   */
  blindIndex(value: string): string {
    const provider = this.requireProvider();
    return createHmac('sha256', provider.blindIndexKey()).update(value, 'utf8').digest('hex');
  }

  /** 型別守衛：是否為本服務產出的密文信封（供上層分辨「已加密欄位」）。 */
  isEnvelope(value: unknown): value is FieldEnvelope {
    if (!value || typeof value !== 'object') return false;
    const e = value as Record<string, unknown>;
    return typeof e.ciphertext === 'string'
      && typeof e.iv === 'string'
      && typeof e.authTag === 'string'
      && typeof e.keyId === 'string'
      && e.alg === FIELD_CRYPTO_ALG;
  }

  private requireProvider(): FieldKeyProvider {
    if (!this.provider) {
      throw new Error('[field-crypto] 欄位級加密未啟用（enabled=false）：拒絕加解密');
    }
    return this.provider;
  }
}
