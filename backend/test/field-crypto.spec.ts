import {
  FieldCryptoService,
  FieldCryptoConfig,
  FieldEnvelope,
  FIELD_CRYPTO_ALG,
  FIELD_CRYPTO_CURRENT_KEY_ID,
  loadFieldCryptoConfig,
} from '../src/deid/field-crypto.service';

/**
 * 🔴 CR-18 Round 1：欄位級加密原語 L 級驗收。
 * 對應 packet acceptance A1（加解密 round-trip＋mutation）/A2（dev 金鑰 fail-closed）/A3（盲索引可查、單向、分離）。
 * 全程測試假資料（假身分證字號、假姓名），不涉真人 PII。
 */

// 32-byte base64 測試金鑰（假金鑰，非正式）。
const KEK = Buffer.alloc(32, 7).toString('base64');
const KEK2 = Buffer.alloc(32, 9).toString('base64');
const SHORT_KEK = Buffer.alloc(16, 1).toString('base64'); // <32 bytes → fail-closed

// 假 PII。
const FAKE_ID = 'A123456789';
const FAKE_ID_SAME = 'A123456789';
const FAKE_ID_OTHER = 'B298765432';
const FAKE_NAME = '假名測試王';

function svc(kek = KEK, overrides: Partial<FieldCryptoConfig> = {}): FieldCryptoService {
  return new FieldCryptoService({ enabled: true, kek, ...overrides });
}

describe('FieldCryptoService — CR-18 欄位級加密原語', () => {
  describe('A1 加解密 round-trip（allow）', () => {
    it('encrypt → 密文信封含全欄位；decrypt 還原原值', () => {
      const s = svc();
      const env = s.encrypt(FAKE_ID);
      expect(env.alg).toBe(FIELD_CRYPTO_ALG);
      expect(env.keyId).toBe(FIELD_CRYPTO_CURRENT_KEY_ID);
      expect(typeof env.ciphertext).toBe('string');
      expect(typeof env.iv).toBe('string');
      expect(typeof env.authTag).toBe('string');
      // 密文不得含明文原值。
      expect(env.ciphertext).not.toContain(FAKE_ID);
      expect(s.decrypt(env)).toBe(FAKE_ID);
    });

    it('每次加密 iv 隨機 → 同值兩次密文不同，但均可解回原值（語意安全）', () => {
      const s = svc();
      const a = s.encrypt(FAKE_ID);
      const b = s.encrypt(FAKE_ID);
      expect(a.ciphertext).not.toBe(b.ciphertext);
      expect(a.iv).not.toBe(b.iv);
      expect(s.decrypt(a)).toBe(FAKE_ID);
      expect(s.decrypt(b)).toBe(FAKE_ID);
    });

    it('中文/多位元組字元 round-trip 正確', () => {
      const s = svc();
      expect(s.decrypt(s.encrypt(FAKE_NAME))).toBe(FAKE_NAME);
    });

    it('isEnvelope 正確分辨密文信封與一般物件/明文', () => {
      const s = svc();
      expect(s.isEnvelope(s.encrypt(FAKE_ID))).toBe(true);
      expect(s.isEnvelope(FAKE_ID)).toBe(false);
      expect(s.isEnvelope({ ciphertext: 'x' })).toBe(false);
      expect(s.isEnvelope(null)).toBe(false);
    });
  });

  describe('A1 mutation（竄改→GCM 驗證失敗→拒；附陰性對照）', () => {
    it('竄改 authTag → decrypt 拋；未竄改同信封可解（鑑別力）', () => {
      const s = svc();
      const env = s.encrypt(FAKE_ID);
      expect(s.decrypt(env)).toBe(FAKE_ID); // 陰性對照：未竄改能解
      const tampered: FieldEnvelope = { ...env, authTag: flipB64(env.authTag) };
      expect(() => s.decrypt(tampered)).toThrow();
    });

    it('竄改 ciphertext → decrypt 拋', () => {
      const s = svc();
      const env = s.encrypt(FAKE_ID);
      const tampered: FieldEnvelope = { ...env, ciphertext: flipB64(env.ciphertext) };
      expect(() => s.decrypt(tampered)).toThrow();
    });

    it('竄改 iv → decrypt 拋', () => {
      const s = svc();
      const env = s.encrypt(FAKE_ID);
      const tampered: FieldEnvelope = { ...env, iv: flipB64(env.iv) };
      expect(() => s.decrypt(tampered)).toThrow();
    });

    it('以非對應 keyId 解（金鑰不符）→ 拋（keyId 綁定）', () => {
      const s = svc();
      const env = s.encrypt(FAKE_ID);
      const wrongKey: FieldEnvelope = { ...env, keyId: 'dev-nonexistent' };
      expect(() => s.decrypt(wrongKey)).toThrow();
    });

    it('非信封物件 → decrypt 拋', () => {
      const s = svc();
      expect(() => s.decrypt({} as FieldEnvelope)).toThrow(/有效的密文信封/);
    });
  });

  describe('A2 dev 金鑰 fail-closed（dependency；故意違規被擋）', () => {
    it('啟用但缺 KEK → 建構即拋（拒啟動）', () => {
      expect(() => new FieldCryptoService({ enabled: true, kek: '' })).toThrow(/fail-closed/);
    });

    it('KEK 解碼 <32 bytes → 建構即拋', () => {
      expect(() => new FieldCryptoService({ enabled: true, kek: SHORT_KEK })).toThrow(/>=32 bytes/);
    });

    it('盲索引金鑰解碼 <32 bytes → 建構即拋', () => {
      expect(() => new FieldCryptoService({ enabled: true, kek: KEK, blindIndexKey: SHORT_KEK })).toThrow(/>=32 bytes/);
    });

    it('loadFieldCryptoConfig：缺 LTCS_FIELD_KEK → kek 空字串 → 服務 fail-closed', () => {
      const cfg = loadFieldCryptoConfig({ LTCS_FIELD_KEK: undefined } as unknown as NodeJS.ProcessEnv);
      expect(cfg.enabled).toBe(true); // 預設 fail-safe 啟用
      expect(cfg.kek).toBe('');
      expect(() => new FieldCryptoService(cfg)).toThrow(/fail-closed/);
    });

    it('loadFieldCryptoConfig：LTCS_FIELD_ENCRYPTION_ENABLED=false → 關閉；關閉下加解密仍拒（不可靜默明文）', () => {
      const cfg = loadFieldCryptoConfig({ LTCS_FIELD_ENCRYPTION_ENABLED: 'false' } as unknown as NodeJS.ProcessEnv);
      expect(cfg.enabled).toBe(false);
      const s = new FieldCryptoService(cfg);
      expect(s.enabled).toBe(false);
      expect(() => s.encrypt(FAKE_ID)).toThrow(/未啟用/);
      expect(() => s.blindIndex(FAKE_ID)).toThrow(/未啟用/);
    });
  });

  describe('A3 盲索引（Wilson 修正①：可查、單向、與密文分離）', () => {
    it('同原值 → 同盲索引（可查）；不同原值 → 不同索引', () => {
      const s = svc();
      expect(s.blindIndex(FAKE_ID)).toBe(s.blindIndex(FAKE_ID_SAME));
      expect(s.blindIndex(FAKE_ID)).not.toBe(s.blindIndex(FAKE_ID_OTHER));
    });

    it('盲索引為 64 字 hex、且不含明文原值（單向、非明文）', () => {
      const s = svc();
      const idx = s.blindIndex(FAKE_ID);
      expect(idx).toMatch(/^[0-9a-f]{64}$/);
      expect(idx).not.toContain(FAKE_ID);
    });

    it('盲索引金鑰與資料金鑰分離：盲索引值 != 密文（不同金鑰、不同用途）', () => {
      const s = svc();
      const idx = s.blindIndex(FAKE_ID);
      const env = s.encrypt(FAKE_ID);
      expect(idx).not.toBe(env.ciphertext);
    });

    it('獨立盲索引金鑰（env 覆寫）→ 與派生版索引不同（確證金鑰可分離管理）', () => {
      const derived = svc().blindIndex(FAKE_ID);
      const explicit = svc(KEK, { blindIndexKey: KEK2 }).blindIndex(FAKE_ID);
      expect(explicit).not.toBe(derived);
    });
  });

  describe('跨實例穩定與金鑰邊界', () => {
    it('同 KEK 的兩個實例：盲索引一致、且可互解對方密文（免持久化、可查、可跨重啟）', () => {
      const s1 = svc(KEK);
      const s2 = svc(KEK);
      expect(s1.blindIndex(FAKE_ID)).toBe(s2.blindIndex(FAKE_ID));
      expect(s2.decrypt(s1.encrypt(FAKE_ID))).toBe(FAKE_ID);
    });

    it('不同 KEK：盲索引不同、且無法解對方密文（金鑰邊界）', () => {
      const s1 = svc(KEK);
      const s2 = svc(KEK2);
      expect(s1.blindIndex(FAKE_ID)).not.toBe(s2.blindIndex(FAKE_ID));
      expect(() => s2.decrypt(s1.encrypt(FAKE_ID))).toThrow();
    });
  });
});

/** 翻轉 base64 字串的一個位元組（確保與原值不同）→ 用於竄改測試。 */
function flipB64(b64: string): string {
  const buf = Buffer.from(b64, 'base64');
  buf[0] = buf[0] ^ 0xff;
  return buf.toString('base64');
}
