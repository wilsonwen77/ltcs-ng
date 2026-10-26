import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';

/** 交易 Bundle entry 的最小形狀（只取形狀檢查需要的欄位）。 */
export interface TxShapeEntry {
  fullUrl?: string;
  resource?: Record<string, unknown>;
  request?: { method?: string; url?: string; ifNoneExist?: string; ifMatch?: string; ifNoneMatch?: string; ifModifiedSince?: string };
}

/**
 * 約束交易 Bundle 形狀＝「只新建」：每個 entry 必為「type-level 純 POST」、資源必有 resourceType、
 * 不得自帶 id（任何型別）、request.url 必＝resource.resourceType（禁 `POST Type/existing` 實例覆寫）、
 * 不得使用 conditional（ifNoneExist / ifMatch / ifNoneMatch / ifModifiedSince），且型別須在 allowedTypes
 * 白名單內；entries 不得為空。
 *
 * 目的（Stage 2，配合 HAPI 層 B1 攔截器）：
 * - type-level 純 POST + 無 client id + 無 conditional ⇒ HAPI 必然「新建」資源，回應 status 必為 201、
 *   location 必為本次交易所建的「新 id」——與 collectCreated 的「逐位置 201 契約」相成，結構性關閉
 *   cp4 Major1（location 解析到既有資源 → 回舊 id）。
 * - 歸屬/租戶/compartment 的 per-entry pre-commit enforce 交給 HAPI 層 B1（TenantProvenanceGuard）；
 *   BFF 不再往上堆手刻事後逐筆讀回驗（打地鼠根因）。本形狀約束＋回應契約是 BFF 需保留的新建結構保證。
 *
 * fail-closed：任一違反即擲 403（穩定碼 BUNDLE_SHAPE_REJECTED），整案不送出、零落地。
 */
export function assertOnlyNewPostEntries(entries: TxShapeEntry[], allowedTypes?: ReadonlySet<string>): void {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new AuthzForbiddenException(AuthzCode.BUNDLE_SHAPE_REJECTED, 'careplan transaction 需至少一個 entry');
  }
  for (const e of entries) {
    const method = e?.request?.method;
    if (method !== 'POST') {
      throw new AuthzForbiddenException(
        AuthzCode.BUNDLE_SHAPE_REJECTED,
        `careplan bundle entry 必須為純 POST 新建(got method=${String(method)})`,
      );
    }
    const resource = e?.resource;
    const resourceType = resource && typeof resource.resourceType === 'string' ? resource.resourceType : '';
    if (!resource || resourceType === '') {
      throw new AuthzForbiddenException(
        AuthzCode.BUNDLE_SHAPE_REJECTED,
        'careplan bundle entry 必須帶 resource 且 resourceType 為非空字串',
      );
    }
    // 任何型別的 client 指定 id 皆拒(含 numeric/object/null)——以「own-property 存在」判，不只字串。
    if (Object.prototype.hasOwnProperty.call(resource, 'id')) {
      throw new AuthzForbiddenException(
        AuthzCode.BUNDLE_SHAPE_REJECTED,
        'careplan bundle entry 不得夾帶 client 指定的 resource.id',
      );
    }
    // request.url 必為 type-level(＝resourceType)，禁 `POST Type/existing` 之實例覆寫。
    if (e?.request?.url !== resourceType) {
      throw new AuthzForbiddenException(
        AuthzCode.BUNDLE_SHAPE_REJECTED,
        `careplan bundle entry request.url 必為 type-level ${resourceType}(got ${String(e?.request?.url)})`,
      );
    }
    const req = e?.request;
    if (req?.ifNoneExist !== undefined || req?.ifMatch !== undefined || req?.ifNoneMatch !== undefined || req?.ifModifiedSince !== undefined) {
      throw new AuthzForbiddenException(
        AuthzCode.BUNDLE_SHAPE_REJECTED,
        'careplan bundle entry 不得使用 conditional(ifNoneExist/ifMatch/ifNoneMatch/ifModifiedSince)',
      );
    }
    if (allowedTypes && !allowedTypes.has(resourceType)) {
      throw new AuthzForbiddenException(
        AuthzCode.BUNDLE_SHAPE_REJECTED,
        `careplan bundle entry 型別不在白名單(got ${resourceType})`,
      );
    }
  }
}
