import { ConflictException } from '@nestjs/common';
import { createHash } from 'crypto';
import { FhirResource } from '../tenant/tenant-authz.service';

/**
 * 冪等「完整內容指紋」共用工具（堵同鍵換內容的重放漏洞）。
 *
 * 問題：ifNoneExist 只綁 Idempotency-Key＋租戶時，同一把 key 換掉內容（劑量/途徑/時間/給藥者…）
 *   會命中既有筆、靜默回原紀錄 200——客戶端誤以為新內容已生效＝資料完整性漏洞。
 * 解法：建立時把「業務內容指紋」一併寫進 resource 的 identifier；重放命中既有筆時，
 *   比對既有筆的指紋與本次內容指紋，不符＝同鍵不同內容衝突→409（真冪等：相同內容才回原筆 200）。
 * 鏡像既有 incident 模組「同 key 不同內容回 409」語意，改為完整指紋（涵蓋所有業務欄位、非逐欄硬寫）。
 */
export const IDEMPOTENCY_FINGERPRINT_SYSTEM = 'https://fhir.ltcs-ng.tw/idempotency-content-fingerprint';

/**
 * 取客戶端原始字串輸入（trim 後空＝null）。
 * 🔴 用於指紋中的「server 會預設當下時間」欄位（如 effectiveDateTime）：
 *   客戶端未帶時兩次請求都是 null（指紋一致、合法重放回 200），客戶端明確換日期才算不同內容（409）。
 *   不可把 server 預設後的時間戳放進指紋，否則同一請求兩次會得不同時間→誤擋。
 */
export function rawString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** 以穩定序列化（排序 key、null 以 sentinel 區分空字串）計算業務內容指紋。 */
export function contentFingerprint(fields: Record<string, string | null>): string {
  const canonical = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k] === null ? '\u0000' : fields[k]}`)
    .join('\u0001');
  return createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}

/** 指紋 → resource identifier（與冪等鍵 identifier 並存；不影響 ifNoneExist 的冪等鍵配對）。 */
export function fingerprintIdentifier(fingerprint: string): { system: string; value: string } {
  return { system: IDEMPOTENCY_FINGERPRINT_SYSTEM, value: fingerprint };
}

/**
 * 冪等命中既有筆時：若既有筆存有指紋且與本次內容指紋不符＝同鍵不同內容→擲 409。
 * 既有筆無指紋（舊資料）時不阻擋（向後相容；新建筆一律帶指紋）。
 */
export function assertIdempotentContentMatch(existing: FhirResource, fingerprint: string, errorCode: string): void {
  const existingFp = (existing as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier
    ?.find((i) => i.system === IDEMPOTENCY_FINGERPRINT_SYSTEM)?.value;
  if (typeof existingFp === 'string' && existingFp !== fingerprint) {
    throw new ConflictException({
      code: errorCode,
      message: '同一 Idempotency-Key 不得用於不同內容（同鍵不同內容衝突）',
    });
  }
}
