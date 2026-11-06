// NFC 身分 adapter 契約型別（對齊 docs/SPEC-mobile-ux-upgrade.md §4.3、附錄 C-low T6）。
// 🔴 本檔僅定義「介面與資料契約」。真機安全綁定（challenge-response 驗 CMAC／nonce／KMS）
//    屬高風險 T7/P5，尚未施工；此處型別不代表真機 NFC 安全綁定完成。
// 雙平台（iOS Core NFC／Android NFC）各自實作、行為 parity（同輸入同結果碼）。

/** 平台別：iOS 走 Core NFC、Android 走原生 NFC。 */
export type NfcPlatform = 'ios' | 'android';

/**
 * NFC 錯誤碼聯集（deny 碼；SSOT＝SPEC §4.3「錯誤碼」＋「綁定狀態機」）。
 * 前六碼為 challenge-response／跨租戶／操作員授權 deny；NFC_DUP_BIND 為重複綁定偵測 deny。
 */
export type NfcError =
  | 'NFC_INVALID_CMAC' // CMAC 驗證失敗（密文不符）
  | 'NFC_REPLAY_COUNTER' // readCtr 未單調遞增（疑重播）
  | 'NFC_NONCE_EXPIRED' // nonce 逾 TTL（≤60s）
  | 'NFC_TAG_REVOKED' // 標籤已撤銷
  | 'NFC_CROSS_TENANT' // 跨租戶越權
  | 'NFC_OPERATOR_UNAUTH' // 操作員未登入／無權
  | 'NFC_DUP_BIND'; // 一 ID 同時綁兩對象

/** 綁定狀態機（SPEC §4.3：issued → bound → suspended → revoked → reissued）。 */
export type NfcBindState = 'issued' | 'bound' | 'suspended' | 'revoked' | 'reissued';

/**
 * 碰卡事件（scan 回傳）。NTAG424 每碰輸出 {uid, readCtr, cmac}；
 * 標籤內容只放不可逆 opaque ID，個資全留伺服器（SPEC §4.3「標籤內容」）。
 */
export interface TagEvent {
  id: string; // opaque tag id（不可逆）
  uid: string; // 晶片 UID
  readCtr: number; // 單調遞增讀取計數（防重播）
  cmac: string; // 動態 SUN／CMAC 密文
  platform: NfcPlatform;
}

/** read(id) 回傳：NDEF 讀取結果。成功帶 record；失敗帶 error（fail-closed）。 */
export interface NdefResult {
  ok: boolean;
  id: string;
  platform: NfcPlatform;
  record: { type: 'uri' | 'text'; value: string } | null; // 失敗為 null，不捏造內容
  error: NfcError | null;
}

/** bind(id,subject)／revoke(id) 回傳：綁定／撤銷結果。 */
export interface BindResult {
  ok: boolean;
  id: string;
  platform: NfcPlatform;
  subject: string | null; // 綁定對象（失敗或撤銷為 null）
  state: NfcBindState | null; // 成功後的狀態機位置；失敗為 null
  error: NfcError | null;
}

/**
 * 雙平台 NFC adapter 契約（SPEC §4.3「雙平台 adapter contract」）。
 * iOS／Android 各自實作、行為 parity 測試保證同輸入同結果碼。
 */
export interface NfcAdapter {
  readonly platform: NfcPlatform;
  /** 🔴 固定為 true：這是 mock／契約實作，不代表真機 NFC 安全綁定完成。 */
  readonly isMock: boolean;
  /** 🔴 mock 標記說明文字（供 UI／稽核顯示，避免誤認已達真機安全）。 */
  readonly mockNote: string;
  scan(): TagEvent;
  read(id: string): NdefResult;
  bind(id: string, subject: string): BindResult;
  revoke(id: string): BindResult;
}
