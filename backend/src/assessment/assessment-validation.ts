import { BadRequestException } from '@nestjs/common';
import { FhirResource } from '../tenant/tenant-authz.service';
import {
  ASSESSMENT_SYSTEM,
  CMS_CODE,
  CMS_LEVEL_CODES,
  NUMERIC_ASSESSMENT_DOMAINS,
} from './assessment-codes';

/**
 * 🔴 評估值域 runtime 驗證 (資料完整性，對齊 worker-g canonical)：通用 Observation 端點不知評估語意、
 * 可寫入越界/非法值。此函式在寫入管線對「評估 Observation」強制值域，越界/非法 → BadRequestException(400)。
 *
 * - 數值型評估(barthel/iadl/spmsq/ad8/gds15/eat10/pain)：結構性整數值域(見 NUMERIC_ASSESSMENT_DOMAINS，單一真相)；
 *   僅允許 valueQuantity.value / valueInteger，越界→400。**只做公開工具已發表上下界，絕無臨床判讀切點**(切點為 L 級 residual、回 Wilson)。
 * - CMS 照顧管理等級(cms)：coded；僅允許 valueCodeableConcept，且碼 ∈ CMSLevel 集(G 實際 10 碼：內容雜湊 CMSLevel-<8hex>)。
 * - fail-closed 白名單：評估碼若帶「非該型別白名單」的 value* 鍵，或取不到可驗證值 → 拒(杜絕藏值繞過)。
 * - 「完全無 value[x]」(pending) 不阻擋(無越界值落地)。本體 + 每個 component 皆驗。
 * 範圍：僅對 Observation.code.coding 含 AssessmentType system 的評估碼生效；其餘一律 no-op。
 */
export function assertAssessmentValueInRange(resource: FhirResource): void {
  if (!resource || (resource as Record<string, unknown>).resourceType !== 'Observation') return;
  const obs = resource as Record<string, unknown>;
  validateHolder(obs.code, obs);
  const comps = Array.isArray(obs.component) ? (obs.component as Array<Record<string, unknown>>) : [];
  for (const comp of comps) validateHolder(comp?.code, comp);
}

function validateHolder(code: unknown, holder: Record<string, unknown> | undefined): void {
  const codings = (code as { coding?: Array<{ system?: string; code?: string }> } | undefined)?.coding;
  if (!Array.isArray(codings) || !holder) return;
  for (const c of codings) {
    if (c?.system !== ASSESSMENT_SYSTEM) continue;
    const domain = typeof c.code === 'string' ? NUMERIC_ASSESSMENT_DOMAINS[c.code] : undefined;
    if (domain) validateNumericRange(holder, domain.label, domain.range);
    else if (c.code === CMS_CODE) validateCms(holder);
  }
}

/** 🔴 Major(Codex)：FHIR value[x] 為 0..1；評估 holder 同時出現多個 value* 鍵一律拒(杜絕混送藏值/繞過)。 */
function assertSingleValueX(label: string, valueKeys: string[]): void {
  if (valueKeys.length > 1) {
    throw new BadRequestException(`${label} 同時提供多個 value[x] [${valueKeys.join(', ')}]——違反 FHIR value[x] 互斥(0..1)`);
  }
}

/**
 * 數值型評估共用驗證(barthel 及 Lane-G 6 碼同一模型，DRY)：白名單 valueQuantity/valueInteger；
 * 單一 value[x]；任何非白名單 value* 或無可驗證值 → 拒；越界(結構性上下界)→拒。
 * **僅結構性值域；不含任何臨床判讀切點。** 值域由呼叫端傳入(NUMERIC_ASSESSMENT_DOMAINS 單一真相)。
 */
function validateNumericRange(
  holder: Record<string, unknown>,
  label: string,
  range: { min: number; max: number },
): void {
  const valueKeys = Object.keys(holder).filter((k) => k.startsWith('value'));
  assertSingleValueX(label, valueKeys);
  const nonWhitelisted = valueKeys.filter((k) => k !== 'valueQuantity' && k !== 'valueInteger');
  if (nonWhitelisted.length > 0) {
    throw new BadRequestException(`${label} 使用不支援的值表述 [${nonWhitelisted.join(', ')}]——僅允許 valueQuantity/valueInteger`);
  }
  const nums: number[] = [];
  const vq = holder.valueQuantity as { value?: unknown } | undefined;
  if (typeof vq?.value === 'number') nums.push(vq.value);
  if (typeof holder.valueInteger === 'number') nums.push(holder.valueInteger as number);
  if (valueKeys.length > 0 && nums.length === 0) {
    throw new BadRequestException(`${label} 無法由值表述取得可驗證數值(需 valueQuantity.value / valueInteger)`);
  }
  for (const v of nums) {
    if (v < range.min || v > range.max) {
      throw new BadRequestException(`${label} 值 ${v} 越界 (允許 ${range.min}–${range.max})`);
    }
  }
}

/** CMS 照顧管理等級：coded；白名單 valueCodeableConcept；碼須 ∈ CMSLevel 集；否則拒。 */
function validateCms(holder: Record<string, unknown>): void {
  const label = 'CMS 照顧管理等級';
  const valueKeys = Object.keys(holder).filter((k) => k.startsWith('value'));
  assertSingleValueX(label, valueKeys);
  const nonWhitelisted = valueKeys.filter((k) => k !== 'valueCodeableConcept');
  if (nonWhitelisted.length > 0) {
    throw new BadRequestException(`${label} 使用不支援的值表述 [${nonWhitelisted.join(', ')}]——僅允許 valueCodeableConcept(CMSLevel 碼)`);
  }
  if (valueKeys.length === 0) return; // 完全無 value[x] → pending，不阻擋
  const vcc = holder.valueCodeableConcept as { coding?: Array<{ code?: unknown }> } | undefined;
  const codes = Array.isArray(vcc?.coding)
    ? vcc!.coding!.map((x) => x?.code).filter((x): x is string => typeof x === 'string' && x !== '')
    : [];
  if (codes.length === 0) {
    throw new BadRequestException(`${label} valueCodeableConcept 無可驗證的等級碼(需 CMSLevel 碼)`);
  }
  const allowed = new Set<string>(CMS_LEVEL_CODES as readonly string[]);
  for (const code of codes) {
    if (!allowed.has(code)) {
      throw new BadRequestException(`${label} 等級碼 '${code}' 非法 (允許 ${CMS_LEVEL_CODES.join('/')})`);
    }
  }
}
