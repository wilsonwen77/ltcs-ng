import {
  EncryptTransformService,
  PiiFieldPolicy,
} from '../src/deid/encrypt-transform.service';
import { FieldCryptoService } from '../src/deid/field-crypto.service';

/**
 * 🔴 CR-18 Round 2.2：PII 加密/解密/遮罩 transform L 級驗收。
 * 對應 packet A1（加密落點＋round-trip＋mutation）/A3（盲索引落點可查）/A5（遮罩=匯出不暴露明文）。
 * 全程測試假資料（假身分證字號）。
 */

const KEK = Buffer.alloc(32, 7).toString('base64');
const NID_EXT = 'https://ltcs-ng.tw/fhir/caregiver-national-id';
const FAKE_ID = 'A123456789';
const FAKE_ID_OTHER = 'B298765432';

const POLICY: PiiFieldPolicy = [
  { extUrl: NID_EXT, field: 'national-id', blindIndex: true, maskTag: '[REDACTED-ID]' },
];

function crypto(): FieldCryptoService {
  return new FieldCryptoService({ enabled: true, kek: KEK });
}

function svc(): EncryptTransformService {
  return new EncryptTransformService(crypto());
}

/** 新建含身分證 extension 的 RelatedPerson（每次深拷貝，transform 就地改）。 */
function relatedPerson(id = FAKE_ID): Record<string, unknown> {
  return {
    resourceType: 'RelatedPerson',
    name: [{ text: '照顧者甲' }], // 非 PII policy 欄位 → 不應被動
    extension: [
      { url: 'https://ltcs-ng.tw/fhir/caregiver-role', valueCode: 'primary-caregiver' }, // 非 policy url
      { url: NID_EXT, valueString: id },
    ],
  };
}

function nidExt(resource: Record<string, unknown>): Record<string, unknown> {
  const exts = resource.extension as Array<Record<string, unknown>>;
  return exts.find((e) => e.url === NID_EXT)!;
}

describe('EncryptTransformService — CR-18 PII 加密/解密/遮罩 transform', () => {
  describe('A1 加密落點（ingest）', () => {
    it('valueString 換為密文複合 extension（ciphertext/iv/authTag/keyId/alg+blindIndex）；明文不留存', () => {
      const s = svc();
      const r = relatedPerson();
      s.encryptResourcePii(r, POLICY);
      const ext = nidExt(r);
      expect(ext.valueString).toBeUndefined();
      expect(s.isEncrypted(ext)).toBe(true);
      const subUrls = (ext.extension as Array<Record<string, unknown>>).map((e) => e.url);
      expect(subUrls).toEqual(expect.arrayContaining(['ciphertext', 'iv', 'authTag', 'keyId', 'alg', 'blindIndex']));
      // 整個資源 JSON 不得含明文原值。
      expect(JSON.stringify(r)).not.toContain(FAKE_ID);
    });

    it('非 policy 欄位不動（role extension、name 保留）', () => {
      const s = svc();
      const r = relatedPerson();
      s.encryptResourcePii(r, POLICY);
      const role = (r.extension as Array<Record<string, unknown>>).find((e) => String(e.url).endsWith('caregiver-role'));
      expect(role?.valueCode).toBe('primary-caregiver');
      expect((r.name as Array<Record<string, unknown>>)[0].text).toBe('照顧者甲');
    });

    it('冪等：加密兩次仍一個密文 extension、仍可解回原值', () => {
      const s = svc();
      const r = relatedPerson();
      s.encryptResourcePii(r, POLICY);
      const firstCipher = s['subValue'](nidExt(r), 'ciphertext');
      s.encryptResourcePii(r, POLICY); // 再加密一次
      expect(s['subValue'](nidExt(r), 'ciphertext')).toBe(firstCipher); // 未重複加密
      s.decryptResourcePii(r, POLICY, () => true);
      expect(nidExt(r).valueString).toBe(FAKE_ID);
    });

    it('fail-closed：加密未啟用（enabled=false）→ encryptResourcePii 拋，不靜默存明文', () => {
      const disabled = new EncryptTransformService(new FieldCryptoService({ enabled: false, kek: '' }));
      const r = relatedPerson();
      expect(() => disabled.encryptResourcePii(r, POLICY)).toThrow(/未啟用/);
    });
  });

  describe('A1 解密（read）＋授權翻轉（鑑別力）', () => {
    it('授權→還原原值；未授權→遮罩 [REDACTED-ID]（同資料、authorizer 翻轉）', () => {
      const s = svc();

      const allowed = relatedPerson();
      s.encryptResourcePii(allowed, POLICY);
      s.decryptResourcePii(allowed, POLICY, () => true);
      expect(nidExt(allowed).valueString).toBe(FAKE_ID);
      expect(s.isEncrypted(nidExt(allowed))).toBe(false);

      const denied = relatedPerson();
      s.encryptResourcePii(denied, POLICY);
      s.decryptResourcePii(denied, POLICY, () => false);
      expect(nidExt(denied).valueString).toBe('[REDACTED-ID]');
      expect(JSON.stringify(denied)).not.toContain(FAKE_ID);
    });

    it('授權回呼帶 field 標籤＋ownerResource（供讀路徑逐資源綁 patient+field 問授權）', () => {
      const s = svc();
      const r = relatedPerson();
      s.encryptResourcePii(r, POLICY);
      const seenFields: string[] = [];
      let seenOwnerType: unknown;
      s.decryptResourcePii(r, POLICY, (args) => {
        seenFields.push(args.field);
        seenOwnerType = (args.ownerResource as Record<string, unknown>)?.resourceType;
        return true;
      });
      expect(seenFields).toEqual(['national-id']);
      expect(seenOwnerType).toBe('RelatedPerson'); // F3：攜帶所屬資源供逐住民綁定
    });

    it('mutation：竄改 ciphertext 子值 → 授權解密拋（GCM 驗證失敗）', () => {
      const s = svc();
      const r = relatedPerson();
      s.encryptResourcePii(r, POLICY);
      const ct = (nidExt(r).extension as Array<Record<string, unknown>>).find((e) => e.url === 'ciphertext')!;
      const buf = Buffer.from(ct.valueString as string, 'base64');
      buf[0] = buf[0] ^ 0xff;
      ct.valueString = buf.toString('base64');
      expect(() => s.decryptResourcePii(r, POLICY, () => true)).toThrow();
    });
  });

  describe('A5 匯出遮罩（不解密、不暴露明文）', () => {
    it('maskResourcePii → [REDACTED-ID]、無明文、無密文信封', () => {
      const s = svc();
      const r = relatedPerson();
      s.encryptResourcePii(r, POLICY);
      s.maskResourcePii(r, POLICY);
      expect(nidExt(r).valueString).toBe('[REDACTED-ID]');
      expect(s.isEncrypted(nidExt(r))).toBe(false);
      expect(JSON.stringify(r)).not.toContain(FAKE_ID);
    });
  });

  describe('A3 盲索引落點（可查）', () => {
    it('加密後 blindIndex 子值＝crypto.blindIndex(原值)；同值同索引、異值異索引', () => {
      const c = crypto();
      const s = new EncryptTransformService(c);
      const r1 = relatedPerson(FAKE_ID);
      const r2 = relatedPerson(FAKE_ID);
      const r3 = relatedPerson(FAKE_ID_OTHER);
      [r1, r2, r3].forEach((r) => s.encryptResourcePii(r, POLICY));
      const idx1 = s.blindIndexOf(nidExt(r1));
      expect(idx1).toBe(c.blindIndex(FAKE_ID)); // 落點正確、可供讀路徑等值查詢
      expect(s.blindIndexOf(nidExt(r2))).toBe(idx1); // 同值同索引（可查）
      expect(s.blindIndexOf(nidExt(r3))).not.toBe(idx1); // 異值異索引
    });
  });

  describe('遞迴：Bundle 內巢狀資源', () => {
    it('Bundle.entry[].resource 內的身分證 extension 也被加密', () => {
      const s = svc();
      const bundle = {
        resourceType: 'Bundle',
        type: 'transaction',
        entry: [{ resource: relatedPerson() }],
      };
      s.encryptResourcePii(bundle, POLICY);
      const rp = (bundle.entry[0].resource as Record<string, unknown>);
      expect(s.isEncrypted(nidExt(rp))).toBe(true);
      expect(JSON.stringify(bundle)).not.toContain(FAKE_ID);
    });
  });

  describe('退修（對抗審 F1/F3/F4/F6）', () => {
    it('F1：policy 欄位為「明文未加密」→ maskResourcePii 仍遮成 maskTag（命中即遮；陰性對照）', () => {
      const s = svc();
      const r = relatedPerson(); // 明文 valueString、未加密
      expect(JSON.stringify(r)).toContain(FAKE_ID); // 遮前有明文
      s.maskResourcePii(r, POLICY);
      expect(nidExt(r).valueString).toBe('[REDACTED-ID]');
      expect(JSON.stringify(r)).not.toContain(FAKE_ID); // 遮後無明文
    });

    it('F4：authorize 擲例外 → 遮罩、不留明文（兜底總函式）', () => {
      const s = svc();
      const r = relatedPerson();
      s.encryptResourcePii(r, POLICY);
      s.decryptResourcePii(r, POLICY, () => {
        throw new Error('boom');
      });
      expect(nidExt(r).valueString).toBe('[REDACTED-ID]');
      expect(JSON.stringify(r)).not.toContain(FAKE_ID);
    });

    it('F3：Bundle 多住民——authorize 依 ownerResource 區分 → 只解本住民、他住民遮罩', () => {
      const s = svc();
      const mk = (id: string, patientRef: string): Record<string, unknown> => ({
        resourceType: 'RelatedPerson',
        patient: { reference: patientRef },
        extension: [{ url: NID_EXT, valueString: id }],
      });
      const bundle = {
        resourceType: 'Bundle',
        type: 'collection',
        entry: [
          { resource: mk('A111111111', 'Patient/pat-A1') },
          { resource: mk('B222222222', 'Patient/pat-OTHER') },
        ],
      };
      s.encryptResourcePii(bundle, POLICY);
      // 只授權 pat-A1（逐資源依 ownerResource 的 patient 判定）。
      s.decryptResourcePii(bundle, POLICY, (args) => {
        const owner = args.ownerResource as Record<string, unknown>;
        return (owner?.patient as Record<string, unknown>)?.reference === 'Patient/pat-A1';
      });
      const rpA = bundle.entry[0].resource as Record<string, unknown>;
      const rpB = bundle.entry[1].resource as Record<string, unknown>;
      expect(nidExt(rpA).valueString).toBe('A111111111'); // 本住民解密
      expect(nidExt(rpB).valueString).toBe('[REDACTED-ID]'); // 他住民遮罩
      expect(JSON.stringify(rpB)).not.toContain('B222222222');
    });

    it('mutation：竄改 iv 或 authTag → 授權解密拋（非只 ciphertext）；拋後資源原封（無半解密）', () => {
      for (const sub of ['iv', 'authTag']) {
        const s = svc();
        const r = relatedPerson();
        s.encryptResourcePii(r, POLICY);
        const target = (nidExt(r).extension as Array<Record<string, unknown>>).find((e) => e.url === sub)!;
        const buf = Buffer.from(target.valueString as string, 'base64');
        buf[0] = buf[0] ^ 0xff;
        target.valueString = buf.toString('base64');
        expect(() => s.decryptResourcePii(r, POLICY, () => true)).toThrow();
        expect(s.isEncrypted(nidExt(r))).toBe(true); // 拋在套用前 → 仍加密、無半解密
      }
    });
  });
});
