import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';

/**
 * 穩定錯誤碼 (QF-08：故意違規被擋需有穩定 error code/message)。
 * 授權相關一律 fail-closed → 403；下游 FHIR 不可用 → 503。
 */
export enum AuthzCode {
  MISSING_TOKEN = 'LTCS-AUTHZ-001-MISSING-TOKEN',
  INVALID_TOKEN = 'LTCS-AUTHZ-002-INVALID-TOKEN',
  BAD_ISSUER = 'LTCS-AUTHZ-003-BAD-ISSUER',
  BAD_AUDIENCE = 'LTCS-AUTHZ-004-BAD-AUDIENCE',
  EXPIRED = 'LTCS-AUTHZ-005-EXPIRED',
  MISSING_CLIENT = 'LTCS-AUTHZ-006-MISSING-CLIENT',
  MISSING_TENANT = 'LTCS-AUTHZ-007-MISSING-TENANT',
  MISSING_PATIENT_CONTEXT = 'LTCS-AUTHZ-008-MISSING-PATIENT-CONTEXT',
  BAD_SCOPE_SYNTAX = 'LTCS-AUTHZ-009-BAD-SCOPE-SYNTAX',
  INSUFFICIENT_SCOPE = 'LTCS-AUTHZ-010-INSUFFICIENT-SCOPE',
  CROSS_TENANT = 'LTCS-AUTHZ-011-CROSS-TENANT',
  UNTAGGED_RESOURCE = 'LTCS-AUTHZ-012-UNTAGGED-RESOURCE',
  AMBIGUOUS_TENANT = 'LTCS-AUTHZ-013-AMBIGUOUS-TENANT',
  CROSS_PATIENT = 'LTCS-AUTHZ-014-CROSS-PATIENT',
  PATIENT_SCOPE_UNBOUNDED = 'LTCS-AUTHZ-015-PATIENT-SCOPE-UNBOUNDED',
  CSRF_ORIGIN_REJECTED = 'LTCS-AUTHZ-016-CSRF-ORIGIN-REJECTED',
  // 交易 Bundle 形狀違規(非純新建 POST、夾帶 client id、使用 conditional)——fail-closed，
  // 確保 HAPI 必新建、回應 location 必為本次交易所建的新 id(配合 HAPI 層 B1 攔截器 per-entry 歸屬 enforce)。
  BUNDLE_SHAPE_REJECTED = 'LTCS-AUTHZ-017-BUNDLE-SHAPE-REJECTED',
}

/** fail-closed：所有授權失敗統一 403，帶穩定 code (依任務要求「缺關鍵一律 403」)。 */
export class AuthzForbiddenException extends ForbiddenException {
  constructor(code: AuthzCode, detail?: string) {
    super({
      statusCode: 403,
      error: 'Forbidden',
      code,
      message: detail ? `${code}: ${detail}` : code,
    });
  }
}

/** 下游 FHIR 不可用 (PoC 期間 HAPI 未起)：優雅回報 503，不洩漏內部細節。 */
export class FhirUnavailableException extends ServiceUnavailableException {
  constructor(detail?: string) {
    super({
      statusCode: 503,
      error: 'Service Unavailable',
      code: 'LTCS-FHIR-503-UPSTREAM-UNAVAILABLE',
      message: `FHIR upstream unavailable${detail ? `: ${detail}` : ''}`,
    });
  }
}
