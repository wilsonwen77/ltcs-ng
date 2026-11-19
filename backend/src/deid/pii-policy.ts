import { PiiFieldPolicy } from './encrypt-transform.service';
import { CAREGIVER_NATIONAL_ID_EXT } from '../intake/caseprofile.contract';

/**
 * 🔴 CR-18 Round 2.3：PII 欄位加密 policy（哪些 FHIR extension url 承載需加密保留的 PII）。
 *
 * 放 deid 域、供 write-pipeline（ingest 加密）與未來讀路徑/匯出接線共用（單一真相）。
 * 本輪範圍＝CR-13 照顧者/代理人身分證（CAREGIVER_NATIONAL_ID_EXT.valueString）：
 *   由「落地抹 [REDACTED-ID]」轉為「加密保留」——密文信封＋盲索引（可查）。
 * 🟡 其餘設計所列 PII（Patient.identifier 身分證、姓名、telecom、address、birthDate）＝後續輪分批納入，
 *    本輪不擴大回歸面。
 */
export const PII_FIELD_POLICY: PiiFieldPolicy = [
  {
    extUrl: CAREGIVER_NATIONAL_ID_EXT,
    field: 'national-id',
    blindIndex: true, // Wilson 修正①：身分證可查（deterministic HMAC 盲索引）。
    maskTag: '[REDACTED-ID]', // 匯出/未授權遮罩沿用既有去識別標記。
  },
];
