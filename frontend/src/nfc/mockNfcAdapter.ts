// 🔴🔴 MOCK — 不代表真機 NFC 安全綁定完成 🔴🔴
// NFC adapter 的「契約級 mock」實作（對齊 docs/SPEC-mobile-ux-upgrade.md §4.3、附錄 C-low T6）。
// 用途：凍結介面與 I/O schema、提供 iOS/Android parity 與每個 NfcError 碼的可重播觸發情境。
//
// 本檔「不」做真正的 challenge-response：
//   - 不驗真 CMAC、不接 KMS 金鑰、不檢真 nonce TTL、不連真機 NFC。
//   真機安全綁定＋狀態機＋AuditEvent 屬高風險 T7/P5，另案施工（§16 gate blocked）。
//
// 設計原則：
//   - 確定性（deterministic）：純函數邏輯、無亂數、無 Date.now，相同輸入→相同結果碼。
//   - parity：結果碼只由（操作, id, subject）決定，與平台無關；平台僅標記於回傳物件。
//   - 可觸發：以「情境標籤 id」驅動每一個 NfcError 碼，測試可重播斷言。
import type {
  BindResult,
  NdefResult,
  NfcAdapter,
  NfcError,
  NfcPlatform,
  TagEvent,
} from './types';

/** 🔴 對外明示的 mock 標記文字（UI／稽核顯示用）。 */
export const MOCK_NFC_NOTE =
  '🔴 MOCK NFC：僅介面契約與 parity 驗證，未做真機 CMAC/nonce/KMS 驗證，不代表真機安全綁定完成。';

/**
 * 可重播的情境標籤 id。測試以這些 id 觸發對應結果；其餘未知 id 一律視為 valid。
 * read 階段可觸發：INVALID_CMAC／REPLAY／NONCE_EXPIRED／TAG_REVOKED／CROSS_TENANT。
 * bind 階段可觸發：TAG_REVOKED／CROSS_TENANT／OPERATOR_UNAUTH／DUP_BIND。
 * revoke 階段可觸發：CROSS_TENANT／OPERATOR_UNAUTH。
 */
export const MOCK_TAG_IDS = {
  valid: 'mock-tag-valid',
  invalidCmac: 'mock-tag-invalid-cmac',
  replay: 'mock-tag-replay',
  nonceExpired: 'mock-tag-nonce-expired',
  revoked: 'mock-tag-revoked',
  crossTenant: 'mock-tag-cross-tenant',
  operatorUnauth: 'mock-tag-operator-unauth',
  dupBind: 'mock-tag-dup-bind',
} as const;

type Scenario =
  | 'valid'
  | 'invalid-cmac'
  | 'replay'
  | 'nonce-expired'
  | 'revoked'
  | 'cross-tenant'
  | 'operator-unauth'
  | 'dup-bind';

const SCENARIO_BY_ID: Readonly<Record<string, Scenario>> = {
  [MOCK_TAG_IDS.valid]: 'valid',
  [MOCK_TAG_IDS.invalidCmac]: 'invalid-cmac',
  [MOCK_TAG_IDS.replay]: 'replay',
  [MOCK_TAG_IDS.nonceExpired]: 'nonce-expired',
  [MOCK_TAG_IDS.revoked]: 'revoked',
  [MOCK_TAG_IDS.crossTenant]: 'cross-tenant',
  [MOCK_TAG_IDS.operatorUnauth]: 'operator-unauth',
  [MOCK_TAG_IDS.dupBind]: 'dup-bind',
};

/** 未知 id → valid（讀取本身不製造錯誤；錯誤由情境標籤驅動）。 */
function scenarioOf(id: string): Scenario {
  return SCENARIO_BY_ID[id] ?? 'valid';
}

/** 確定性雜湊（FNV-1a → 8 位 hex）；平台無關，確保 parity 下 cmac/uid 一致。 */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** 由 id 衍生確定性 uid（平台無關）。 */
function uidOf(id: string): string {
  return `UID-${fnv1a(id)}`;
}

/** 由 uid＋readCtr 衍生確定性 CMAC（平台無關；非真密碼學，僅供 mock parity）。 */
function cmacOf(uid: string, readCtr: number): string {
  return `CMAC-${fnv1a(`${uid}|${readCtr}`)}`;
}

/**
 * 建立 mock NFC adapter。
 * @param platform 'ios'（Core NFC）或 'android'（原生 NFC）；僅影響回傳物件的 platform 標記，不影響結果碼。
 * @returns NfcAdapter 實作；isMock 固定 true、mockNote 明示非真機安全綁定。
 */
export function createMockNfcAdapter(platform: NfcPlatform): NfcAdapter {
  const deny = <T extends NdefResult | BindResult>(base: T, error: NfcError): T => ({
    ...base,
    ok: false,
    error,
  });

  return {
    platform,
    isMock: true, // 🔴 永遠為 true：契約 mock，不代表真機安全綁定完成
    mockNote: MOCK_NFC_NOTE,

    // scan：回傳確定性的有效碰卡事件（固定 valid 標籤；無亂數／無時間）。
    scan(): TagEvent {
      const id = MOCK_TAG_IDS.valid;
      const uid = uidOf(id);
      const readCtr = 1;
      return { id, uid, readCtr, cmac: cmacOf(uid, readCtr), platform };
    },

    // read：依情境標籤回 NDEF 或 deny 碼（fail-closed，失敗時 record=null）。
    read(id: string): NdefResult {
      const base: NdefResult = { ok: true, id, platform, record: null, error: null };
      switch (scenarioOf(id)) {
        case 'invalid-cmac':
          return deny(base, 'NFC_INVALID_CMAC');
        case 'replay':
          return deny(base, 'NFC_REPLAY_COUNTER');
        case 'nonce-expired':
          return deny(base, 'NFC_NONCE_EXPIRED');
        case 'revoked':
          return deny(base, 'NFC_TAG_REVOKED');
        case 'cross-tenant':
          return deny(base, 'NFC_CROSS_TENANT');
        default:
          // 有效：只回不可逆 opaque URI（個資全留伺服器）。
          return { ...base, record: { type: 'uri', value: `https://tenant.example/t/${id}` } };
      }
    },

    // bind：綁定對象；依情境觸發 REVOKED／CROSS_TENANT／OPERATOR_UNAUTH／DUP_BIND。
    bind(id: string, subject: string): BindResult {
      const base: BindResult = { ok: true, id, platform, subject: null, state: null, error: null };
      switch (scenarioOf(id)) {
        case 'revoked':
          return deny(base, 'NFC_TAG_REVOKED');
        case 'cross-tenant':
          return deny(base, 'NFC_CROSS_TENANT');
        case 'operator-unauth':
          return deny(base, 'NFC_OPERATOR_UNAUTH');
        case 'dup-bind':
          return deny(base, 'NFC_DUP_BIND');
        default:
          // 有效：空 subject 視為操作員未提供有效對象 → OPERATOR_UNAUTH（fail-closed）。
          if (subject.trim() === '') return deny(base, 'NFC_OPERATOR_UNAUTH');
          return { ...base, subject, state: 'bound' };
      }
    },

    // revoke：撤銷；依情境觸發 CROSS_TENANT／OPERATOR_UNAUTH，否則回 state=revoked。
    revoke(id: string): BindResult {
      const base: BindResult = { ok: true, id, platform, subject: null, state: null, error: null };
      switch (scenarioOf(id)) {
        case 'cross-tenant':
          return deny(base, 'NFC_CROSS_TENANT');
        case 'operator-unauth':
          return deny(base, 'NFC_OPERATOR_UNAUTH');
        default:
          return { ...base, state: 'revoked' };
      }
    },
  };
}
