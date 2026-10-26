import { BadRequestException } from '@nestjs/common';
import { FhirResource } from '../tenant/tenant-authz.service';

/**
 * 🔴 Critical(Codex b5 + 控制中心裁示)：解析器歧義跨病人/跨資源繞過的「結構性」根治。
 *
 * 問題：BFF 以字串比對判斷 reference 指向哪個 Patient/Practitioner，但 HAPI 依 RFC3986 解析
 * (消 `.`/`..`、百分比解碼)。兩者解讀不一致 → `Patient/pat-A1/../pat-OTHER`、`%2e%2e`、指他處的
 * 絕對 URL 可讓 BFF 判為本人/本資源而 HAPI 實寫他人 → 授權繞過與去敏繞過。
 *
 * 根治(非逐形態打地鼠)：authz/去敏「之前」對「每一個 reference 字串」統一強制「乾淨、無歧義」白名單；
 * 任何非正規/有穿越疑慮者一律 fail-closed(400)。統一套用所有寫入路徑(fhir/claims/flags/intake)的
 * 所有 reference(subject/actor/owner/link.other/Bundle entry/contained…)——單一函式、單一真相。
 *
 * 允許的乾淨形態：
 *   - contained 本地參照：`#<id>`
 *   - 相對參照：`<ResourceType>/<id>` (可帶 `/_history/<vid>`)
 *   - 交易內部參照：`urn:uuid:<...>` / `urn:oid:<...>` (intake transaction Bundle 用)
 * 一律拒絕(歧義/穿越)：指他處的絕對 URL(http(s)://…)、含 `..`/`.` 路徑段、百分比編碼(`%`)、
 *   多餘路徑段、空白或白名單外字元。
 *
 * 註：FHIR id 允許字元為 `[A-Za-z0-9.-]{1,64}`；單一 id 內含 `.`(如 `1.2.3`)合法且非路徑段穿越
 *   (RFC3986 僅視「整段」為 `.`/`..` 才是 dot-segment)，故白名單接受、不誤殺。
 */
// FHIR R4 id 合法字元為 [A-Za-z0-9-.]{1,64}(可含前導 `-`/`.`)；不得整段恰為 `.`/`..`(RFC3986 dot-segment)。
const FHIR_ID = '[A-Za-z0-9.\\-]{1,64}';
const RE_CONTAINED = new RegExp(`^#(${FHIR_ID})$`);
const RE_RELATIVE = new RegExp(`^[A-Z][A-Za-z]+/(${FHIR_ID})(?:/_history/(${FHIR_ID}))?$`);
const RE_URN = /^urn:(uuid|oid):[A-Za-z0-9.\-:]+$/;

export const UNSAFE_REFERENCE_CODE = 'LTCS-REF-001-UNSAFE-REFERENCE';

const isDotSeg = (s: string | undefined): boolean => s === '.' || s === '..';

function isCleanReference(ref: string): boolean {
  if (ref.includes('%')) return false; // 杜絕 %2e%2e / %2f 編碼穿越
  if (RE_URN.test(ref)) return true;
  const mc = RE_CONTAINED.exec(ref);
  if (mc) return !isDotSeg(mc[1]); // #id：id 不得為 . / ..
  const mr = RE_RELATIVE.exec(ref);
  if (mr) return !isDotSeg(mr[1]) && !isDotSeg(mr[2]); // ResourceType/id[/_history/vid]：各段不得為 . / ..
  return false;
}

/**
 * 遞迴掃描資源內「所有」`reference` 字串；任一非乾淨/歧義 → BadRequestException(400, 穩定碼)。
 * 置於寫入管線最前(authz/去敏之前)，確保後續一切比對皆基於無歧義 reference。
 */
export function assertSafeReferences(resource: FhirResource): void {
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const obj = node as Record<string, unknown>;
    // 🔴 控制中心裁定(2026-10-24, QF-09 fail-closed)：型別「無法安全解析」的 logical Reference
    // (帶單一 identifier 物件、無 literal `reference`、且無「非空字串 type」) 一律拒(400)——
    // 杜絕 identifier-only / `type:''` / `type:null` 以 identifier 夾帶他病人或洩員工 display。
    // (資源自身 identifier 為陣列，非單一物件，不誤殺;有「非空 type」者型別可解析→交後段,其「誤標
    //  type」之精確判定屬型別驅動線＝Lane-G StructureDefinition 型別表＋官方 validator,與 M3 同線。)
    // 🔴 Major(Codex b5)：不以 `resourceType` 字串豁免——真資源的 identifier 為「陣列」(已由
    // !Array.isArray 排除)，故單一 identifier 物件必為 Reference.identifier;偽造 `resourceType`
    // 字串塞進 Reference 位置不得繞過。判據＝單一 identifier 物件 + 無 literal reference + 無非空 type。
    const ident = obj.identifier;
    const hasUsableType = typeof obj.type === 'string' && (obj.type as string).trim() !== '';
    const isUnresolvableLogicalRef =
      typeof obj.reference !== 'string' && !hasUsableType &&
      ident !== null && typeof ident === 'object' && !Array.isArray(ident);
    if (isUnresolvableLogicalRef) {
      throw new BadRequestException(
        `${UNSAFE_REFERENCE_CODE}: logical reference 型別無法安全解析(無 literal reference 且無 type)，拒絕(請用 ResourceType/id 或 urn;型別驅動解析上線前 fail-closed)`,
      );
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'reference' && typeof v === 'string') {
        if (!isCleanReference(v)) {
          throw new BadRequestException(
            `${UNSAFE_REFERENCE_CODE}: 參照 '${v}' 非正規/有穿越歧義，拒絕(僅允許 #id / ResourceType/id[/_history/v] / urn:uuid|oid)`,
          );
        }
      } else {
        walk(v);
      }
    }
  };
  walk(resource);
}
