// T6 驗收：NfcAdapter 介面＋Mock（對齊 docs/SPEC-mobile-ux-upgrade.md §4.3、附錄 C-low T6）。
// 驗收點：(a) 每個 NfcError 碼可被觸發並斷言 (b) iOS/Android parity（同輸入同碼）
//        (c) scan/read/bind/revoke 回固定結構 (d) mock 標記存在。
import { describe, expect, it } from 'vitest';
import {
  MOCK_NFC_NOTE,
  MOCK_TAG_IDS,
  createMockNfcAdapter,
} from '../nfc/mockNfcAdapter';
import type { NfcError, NfcPlatform } from '../nfc/types';

const PLATFORMS: NfcPlatform[] = ['ios', 'android'];
const ALL_ERRORS: NfcError[] = [
  'NFC_INVALID_CMAC',
  'NFC_REPLAY_COUNTER',
  'NFC_NONCE_EXPIRED',
  'NFC_TAG_REVOKED',
  'NFC_CROSS_TENANT',
  'NFC_OPERATOR_UNAUTH',
  'NFC_DUP_BIND',
];

// 以 adapter 觸發某錯誤碼的最小情境（涵蓋 read／bind／revoke 三種操作面）。
function triggerError(a: ReturnType<typeof createMockNfcAdapter>, code: NfcError): NfcError | null {
  switch (code) {
    case 'NFC_INVALID_CMAC':
      return a.read(MOCK_TAG_IDS.invalidCmac).error;
    case 'NFC_REPLAY_COUNTER':
      return a.read(MOCK_TAG_IDS.replay).error;
    case 'NFC_NONCE_EXPIRED':
      return a.read(MOCK_TAG_IDS.nonceExpired).error;
    case 'NFC_TAG_REVOKED':
      return a.read(MOCK_TAG_IDS.revoked).error;
    case 'NFC_CROSS_TENANT':
      return a.read(MOCK_TAG_IDS.crossTenant).error;
    case 'NFC_OPERATOR_UNAUTH':
      return a.bind(MOCK_TAG_IDS.operatorUnauth, 'staff/op-1').error;
    case 'NFC_DUP_BIND':
      return a.bind(MOCK_TAG_IDS.dupBind, 'patient/pat-1').error;
    default:
      return null;
  }
}

describe('mock NfcAdapter — 介面契約與 mock 標記', () => {
  it('(d) mock 標記存在：isMock=true、mockNote 明示非真機安全綁定', () => {
    const a = createMockNfcAdapter('ios');
    expect(a.isMock).toBe(true);
    expect(a.mockNote).toBe(MOCK_NFC_NOTE);
    expect(a.mockNote).toMatch(/MOCK/);
    expect(a.mockNote).toMatch(/不代表真機安全綁定完成/);
  });

  it('(c) scan 回固定結構：id/uid/readCtr/cmac/platform 齊備且確定性', () => {
    const a = createMockNfcAdapter('android');
    const e1 = a.scan();
    const e2 = a.scan();
    expect(e1).toEqual(e2); // 確定性：同輸入同輸出
    expect(e1.id).toBe(MOCK_TAG_IDS.valid);
    expect(e1.uid).toMatch(/^UID-/);
    expect(e1.cmac).toMatch(/^CMAC-/);
    expect(typeof e1.readCtr).toBe('number');
    expect(e1.platform).toBe('android');
  });

  it('(c) read 有效標籤回固定結構：ok、record(uri)、error=null', () => {
    const a = createMockNfcAdapter('ios');
    const r = a.read(MOCK_TAG_IDS.valid);
    expect(r).toMatchObject({ ok: true, id: MOCK_TAG_IDS.valid, platform: 'ios', error: null });
    expect(r.record).toEqual({ type: 'uri', value: `https://tenant.example/t/${MOCK_TAG_IDS.valid}` });
  });

  it('(c) bind 有效回固定結構：ok、subject、state=bound、error=null', () => {
    const a = createMockNfcAdapter('ios');
    const r = a.bind(MOCK_TAG_IDS.valid, 'patient/pat-1');
    expect(r).toMatchObject({
      ok: true,
      id: MOCK_TAG_IDS.valid,
      platform: 'ios',
      subject: 'patient/pat-1',
      state: 'bound',
      error: null,
    });
  });

  it('(c) revoke 有效回固定結構：ok、state=revoked、error=null', () => {
    const a = createMockNfcAdapter('android');
    const r = a.revoke(MOCK_TAG_IDS.valid);
    expect(r).toMatchObject({ ok: true, id: MOCK_TAG_IDS.valid, platform: 'android', state: 'revoked', error: null });
  });

  // (a) 每個 NfcError 碼皆可被觸發並斷言。
  describe('(a) 每個 NfcError 碼皆可觸發', () => {
    for (const code of ALL_ERRORS) {
      it(`觸發 ${code}`, () => {
        const a = createMockNfcAdapter('ios');
        const got = triggerError(a, code);
        expect(got).toBe(code);
      });
    }

    it('deny 時 fail-closed：read 失敗 record=null、ok=false', () => {
      const a = createMockNfcAdapter('ios');
      const r = a.read(MOCK_TAG_IDS.revoked);
      expect(r.ok).toBe(false);
      expect(r.record).toBeNull();
      expect(r.error).toBe('NFC_TAG_REVOKED');
    });
  });

  // (b) parity：同輸入在 ios/android 回同碼。
  describe('(b) iOS/Android parity（同輸入同結果碼）', () => {
    const ios = createMockNfcAdapter('ios');
    const android = createMockNfcAdapter('android');

    for (const code of ALL_ERRORS) {
      it(`parity 錯誤碼 ${code}：ios===android`, () => {
        expect(triggerError(ios, code)).toBe(triggerError(android, code));
      });
    }

    it('parity 有效流程：read/bind/revoke 結果碼一致（忽略 platform 欄）', () => {
      const strip = <T extends { platform: NfcPlatform }>(o: T) => ({ ...o, platform: 'x' });
      expect(strip(ios.read(MOCK_TAG_IDS.valid))).toEqual(strip(android.read(MOCK_TAG_IDS.valid)));
      expect(strip(ios.bind(MOCK_TAG_IDS.valid, 'patient/pat-1'))).toEqual(
        strip(android.bind(MOCK_TAG_IDS.valid, 'patient/pat-1')),
      );
      expect(strip(ios.revoke(MOCK_TAG_IDS.valid))).toEqual(strip(android.revoke(MOCK_TAG_IDS.valid)));
    });

    it('parity scan：除 platform 外 uid/readCtr/cmac 一致', () => {
      const a = ios.scan();
      const b = android.scan();
      expect({ ...a, platform: 'x' }).toEqual({ ...b, platform: 'x' });
    });
  });
});
