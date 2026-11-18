import { Body, Controller, Headers, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { AuthzCode, AuthzForbiddenException, FhirUnavailableException } from '../common/authz-error';
import { scopesAllow, hasPatientScope } from '../auth/scope';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { ltc3EligibilityExtension, ltc3IntakeEligibility } from './intake-eligibility.contract';
import { CaregiverInput, CaregiverRole, CaseProfileFields, CAREGIVER_ROLE, applyCaseProfile, mapCaregiver } from './caseprofile.contract';

/** 開案冪等鍵的 FHIR business identifier system (蓋在 EpisodeOfCare 作為 case 錨點)。 */
export const INTAKE_IDEMPOTENCY_SYSTEM = 'https://ltcs-ng.tw/fhir/intake-idempotency';
/** CMS 照護等級的 coding system (cmsLevel 便利欄位 → EpisodeOfCare.type coding)。 */
export const CMS_LEVEL_SYSTEM = 'https://ltcs-ng.tw/cms-level';
/** 床位指派暫以標準型別 Basic 承載 (待 worker-g 自訂 profile)。 */
export const BED_ASSIGNMENT_TYPE = 'Basic';
export const BED_ASSIGNMENT_SYSTEM = 'https://ltcs-ng.tw/bed-assignment';
/** R3 便利欄位映射 system/url。 */
export const SERVICE_TYPE_SYSTEM = 'https://ltcs-ng.tw/service-type'; // 服務型態
export const WELFARE_STATUS_SYSTEM = 'https://ltcs-ng.tw/welfare-status'; // 福利身份
export const LIVING_SITUATION_EXT = 'https://ltcs-ng.tw/fhir/living-situation'; // 居住狀況(Patient extension)

/**
 * /intake/case 聚合請求契約（方案 A，worker-b 定稿；供 frontend submitIntake 對齊）。
 * 皆為「部分資源」(免帶 resourceType，後端蓋)；patient 與 episodeOfCare 必填，其餘選填。
 */
interface IntakeCaseBody {
  // 住民：便利欄位 preferredLanguage(常用語言→Patient.communication)、livingSituation(居住狀況→extension)；
  //   CR-13 深欄位(障礙程度/福利身份/原住民/經緯度/里程/家系圖生態圖→extension/address)；姓名保留
  patient?: Record<string, unknown> & { preferredLanguage?: string; livingSituation?: string } & CaseProfileFields;
  // 主要聯絡人(家屬)：便利欄位 phone(→telecom)、relationship(字串→relationship[{text}])
  relatedPerson?: Record<string, unknown> & { phone?: string; relationship?: unknown };
  // CR-13 照顧者(主要+次要)：RelatedPerson(加 role extension)；身分證→valueString(去識別)、姓名保留
  caregivers?: { primary?: CaregiverInput; secondary?: CaregiverInput };
  // CR-13 代理人(法定代理/委任)：RelatedPerson(role=agent)
  agent?: CaregiverInput;
  // 開案：便利欄位 cmsLevel(CMS 等級)、serviceType(服務型態)→EpisodeOfCare.type coding
  episodeOfCare?: Record<string, unknown> & { cmsLevel?: string; serviceType?: string };
  // 給付：便利欄位 welfareStatus(福利身份)→Coverage.type coding
  coverage?: Record<string, unknown> & { welfareStatus?: string };
  bedAssignment?: Record<string, unknown>; // 配床 (選填；Basic 暫代)
}

/**
 * 北極星「一次輸入、自動跑完後續」的開案聚合端點。
 * 單一 POST /intake/case → 交易性(FHIR transaction Bundle，HAPI 原子，全成功或整體回滾)串接建檔：
 *   Patient → RelatedPerson(家屬) → EpisodeOfCare(開案) → Coverage(給付) → BedAssignment(配床)。
 * 安全：租戶後端蓋章(不信前端 tenant，夾帶他租戶→403)、去識別(人員姓名英文亂碼)、
 *   擋 patient-level token(開新案需 user 級)、Idempotency-Key 去重(重放只落一套)。共用既有 WritePipeline/FHIR_CLIENT。
 */
@Controller('intake')
@UseGuards(SmartAuthGuard)
export class IntakeController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireCreate(ctx: SmartContext, resourceType: string): void {
    if (!scopesAllow(ctx.scopes, resourceType, 'c')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.c`);
    }
  }

  @Post('case')
  async createCase(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: IntakeCaseBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);

    // 🔴 開新案＝建立新住民：patient-level token 無法界定(其 launch patient 非此新住民) → 一律拒。
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'patient-level scope cannot open a new case');
    }

    // Idempotency-Key 必填 + 安全字元集 (會進入 identifier 搜尋查詢，杜絕注入)。
    const idempotencyKey = typeof idemHeader === 'string' ? idemHeader.trim() : '';
    if (idempotencyKey === '') {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'intake requires non-empty Idempotency-Key header');
    }
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(idempotencyKey)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'Idempotency-Key has invalid characters');
    }

    // 必填內容檢查 (fail-closed)。
    if (!body?.patient || typeof body.patient !== 'object') {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'intake requires patient');
    }
    if (!body?.episodeOfCare || typeof body.episodeOfCare !== 'object') {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'intake requires episodeOfCare');
    }

    // 建檔 scope 檢查 (每個將建型別需 create)。
    this.requireCreate(ctx, 'Patient');
    this.requireCreate(ctx, 'EpisodeOfCare');
    const hasCaregiver = !!(body.caregivers?.primary || body.caregivers?.secondary || body.agent);
    if (body.relatedPerson || hasCaregiver) this.requireCreate(ctx, 'RelatedPerson');
    if (body.coverage) this.requireCreate(ctx, 'Coverage');
    if (body.bedAssignment) this.requireCreate(ctx, BED_ASSIGNMENT_TYPE);

    // ── 原子冪等：每個子資源都蓋上「開案冪等 identifier」，並在交易 entry 設 If-None-Exist
    //    (identifier + 本租戶 _security)。HAPI 伺服器端「條件式建立」為原子——重放(含併發)每型別
    //    命中既有即 reuse、不重複落地；杜絕 search-before 的競態假綠。 ──
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    // 🔴 CR-13：同一型別可有多筆(RelatedPerson＝主要聯絡人＋主要/次要照顧者＋代理人)。冪等以 identifier.value 命中，
    //   若同型別多筆共用同一冪等值會「塌成一筆」(findByIfNoneExist 命中第一筆) → 每個 RelatedPerson 需「角色後綴」
    //   的獨立冪等值，各自 If-None-Exist，確保重放各自 reuse、不互相覆蓋。主資源(Patient/EoC/Coverage/Bed)型別
    //   互異，沿用基礎冪等值(無後綴)＝不改既有行為。
    const idemValue = (suffix?: string): string => (suffix ? `${idempotencyKey}:${suffix}` : idempotencyKey);
    const ifNoneFor = (suffix?: string): string =>
      `identifier=${INTAKE_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idemValue(suffix))}&${sec.key}=${sec.value}`;
    const withIdem = (input: Record<string, unknown>, suffix?: string): Record<string, unknown> => {
      const existing = Array.isArray((input as { identifier?: unknown }).identifier)
        ? ((input as { identifier: Array<{ system?: string }> }).identifier).filter((i) => i?.system !== INTAKE_IDEMPOTENCY_SYSTEM)
        : [];
      return { ...input, identifier: [...existing, { system: INTAKE_IDEMPOTENCY_SYSTEM, value: idemValue(suffix) }] };
    };

    // ── 建交易 Bundle (urn:uuid 內部參照；HAPI 原子解析 + 原子條件建立) ──
    const urnPatient = `urn:uuid:${randomUUID()}`;
    const patientRef = { reference: urnPatient };
    const entries: Array<Record<string, unknown>> = [];

    // R3＋CR-13：便利欄位(常用語言/居住/深欄位：障礙程度/福利身份/原住民/經緯度/里程/家系圖生態圖)映射到 FHIR 後再入管線。
    entries.push(this.entry(urnPatient, this.prep(ctx, 'Patient', withIdem(this.mapPatient(body.patient))), ifNoneFor()));

    if (body.relatedPerson) {
      entries.push(this.entry(`urn:uuid:${randomUUID()}`, this.prep(ctx, 'RelatedPerson', withIdem({ ...this.mapRelatedPerson(body.relatedPerson), patient: patientRef })), ifNoneFor()));
    }

    // CR-13 照顧者/代理人：各為獨立 RelatedPerson，角色後綴冪等值(杜絕塌成一筆)；身分證經去識別、姓名保留。
    const addCaregiver = (input: CaregiverInput | undefined, role: CaregiverRole, suffix: string): void => {
      if (!input) return;
      entries.push(this.entry(`urn:uuid:${randomUUID()}`, this.prep(ctx, 'RelatedPerson', withIdem({ ...mapCaregiver(input, role), patient: patientRef }, suffix)), ifNoneFor(suffix)));
    };
    addCaregiver(body.caregivers?.primary, CAREGIVER_ROLE.primary, 'primary-caregiver');
    addCaregiver(body.caregivers?.secondary, CAREGIVER_ROLE.secondary, 'secondary-caregiver');
    addCaregiver(body.agent, CAREGIVER_ROLE.agent, 'agent');

    const eocBase: Record<string, unknown> = { ...this.mapEpisodeOfCare(body.episodeOfCare), patient: patientRef };
    entries.push(this.entry(`urn:uuid:${randomUUID()}`, this.prep(ctx, 'EpisodeOfCare', withIdem(eocBase)), ifNoneFor()));

    if (body.coverage) {
      entries.push(this.entry(`urn:uuid:${randomUUID()}`, this.prep(ctx, 'Coverage', withIdem({ ...this.mapCoverage(body.coverage), beneficiary: patientRef })), ifNoneFor()));
    }

    if (body.bedAssignment) {
      const bedInput = { ...body.bedAssignment };
      if (!bedInput.code) bedInput.code = { coding: [{ system: BED_ASSIGNMENT_SYSTEM, code: 'bed-assign' }] };
      entries.push(this.entry(`urn:uuid:${randomUUID()}`, this.prep(ctx, BED_ASSIGNMENT_TYPE, withIdem({ ...bedInput, subject: patientRef })), ifNoneFor()));
    }

    const bundle: FhirResource = { resourceType: 'Bundle', type: 'transaction', entry: entries } as unknown as FhirResource;

    // 交易執行 (HAPI 原子：全成功或整體回滾；失敗 → client 擲錯，不留半套)。
    const response = await this.fhir.transaction(ctx.tenant, bundle);

    // 出口租戶複驗整份回應 (任一跨租戶 → 403，整案不外送)。
    this.tenantAuthz.enforce(response, ctx.tenant);

    const { byType, statusByType } = this.collect(response);
    const eoc = byType['EpisodeOfCare'];
    // 🔴 Major(Codex r3)：嚴格解析「3 位狀態碼」(後接空白或結尾)——杜絕 '2000'/'201x' 等被 startsWith 誤判。
    const code = this.statusCode(statusByType['EpisodeOfCare'] ?? '');
    const isNew = code === '201';
    const isReuse = code === '200';
    // 🔴 Major(Codex r2)：嚴格驗交易回應——EpisodeOfCare 必須存在、有 id、且狀態碼∈{200,201}；
    // 否則(缺 EoC/異常 status/無法解析)視為交易未明確成功 → 503，不得以 created:false 回 200 假綠。
    if (!eoc || !eoc.id || !(isNew || isReuse)) {
      throw new FhirUnavailableException('intake transaction response missing or invalid EpisodeOfCare');
    }
    // CR-13：同型別可多筆(多個 RelatedPerson)——回應帶「全部」資源(非 byType 去重)，供照顧者/代理人逐筆 readback。
    // 既有單型別 fixtures 不含重複型別 → resources 長度與行為不變(無回歸)。
    const allResources = this.allResources(response);
    res.status(isNew ? 201 : 200);
    return {
      created: isNew,
      idempotencyKey,
      caseId: eoc?.id,
      patientId: byType['Patient']?.id,
      episodeOfCareId: eoc?.id,
      relatedPersonId: byType['RelatedPerson']?.id,
      coverageId: byType['Coverage']?.id,
      bedAssignmentId: byType[BED_ASSIGNMENT_TYPE]?.id,
      // CR-13 照顧者/代理人：全部 RelatedPerson(含主要聯絡人)；呼叫端可依 caregiver-role extension 辨識角色。
      relatedPersons: allResources.filter((r) => r.resourceType === 'RelatedPerson'),
      resources: allResources,
    };
  }

  // ── R3 便利欄位 → FHIR 屬性映射 (便利欄位自 raw spread 剝離，不污染 FHIR 資源) ──
  /** 住民：preferredLanguage→communication、livingSituation→extension；其餘原樣。 */
  private mapPatient(input: Record<string, unknown>): Record<string, unknown> {
    // CR-13：先剝離深欄位便利鍵(不污染 FHIR)，其餘(含既有 preferredLanguage/livingSituation)如常映射。
    const {
      preferredLanguage, livingSituation,
      disabilityLevel, welfareStatus, indigenous, indigenousPeople, geolocation, mileageToFacilityKm, genogramRef, ecomapRef,
      ...rest
    } = input as Record<string, unknown> & { preferredLanguage?: unknown; livingSituation?: unknown } & CaseProfileFields;
    const out: Record<string, unknown> = { ...rest };
    if (typeof preferredLanguage === 'string' && preferredLanguage !== '') {
      out.communication = [...(Array.isArray(rest.communication) ? rest.communication : []), { language: { text: preferredLanguage }, preferred: true }];
    }
    if (typeof livingSituation === 'string' && livingSituation !== '') {
      out.extension = [...(Array.isArray(rest.extension) ? rest.extension : []), { url: LIVING_SITUATION_EXT, valueString: livingSituation }];
    }
    // CR-13 深欄位：障礙程度/福利身份(強制 enum→400)、原住民、經緯度、里程、家系圖/生態圖(非參照→400)。就地加 extension/address。
    applyCaseProfile(out, { disabilityLevel, welfareStatus, indigenous, indigenousPeople, geolocation, mileageToFacilityKm, genogramRef, ecomapRef });
    return out;
  }

  /** 主要聯絡人：phone→telecom、relationship(字串→[{text}]、已是陣列則原樣)。 */
  private mapRelatedPerson(input: Record<string, unknown>): Record<string, unknown> {
    const { phone, relationship, ...rest } = input as Record<string, unknown> & { phone?: unknown; relationship?: unknown };
    const out: Record<string, unknown> = { ...rest };
    if (typeof phone === 'string' && phone !== '') {
      out.telecom = [...(Array.isArray(rest.telecom) ? rest.telecom : []), { system: 'phone', value: phone }];
    }
    if (typeof relationship === 'string' && relationship !== '') out.relationship = [{ text: relationship }];
    else if (relationship !== undefined) out.relationship = relationship; // 已是 FHIR 結構 → 原樣
    return out;
  }

  /** 開案：cmsLevel + serviceType → EpisodeOfCare.type coding(併入既有 type)；預設 status=active。 */
  private mapEpisodeOfCare(input: Record<string, unknown>): Record<string, unknown> {
    const { cmsLevel, serviceType, ...rest } = input as Record<string, unknown> & { cmsLevel?: unknown; serviceType?: unknown };
    const out: Record<string, unknown> = { status: 'active', ...rest };
    const types: unknown[] = Array.isArray(rest.type) ? [...rest.type] : [];
    if (typeof cmsLevel === 'string' && cmsLevel !== '') types.push({ coding: [{ system: CMS_LEVEL_SYSTEM, code: cmsLevel }] });
    if (typeof serviceType === 'string' && serviceType !== '') types.push({ coding: [{ system: SERVICE_TYPE_SYSTEM, code: serviceType }] });
    if (types.length > 0) out.type = types;
    // 長照3.0 開案資格放寬（參數化、以服務發生日選版本）：記錄已套用的放寬旗標於 EpisodeOfCare。
    // intake 不設年齡/外籍看護拒收路徑＝放寬即「不擋」；此 extension 純記錄、無金額（四包錢＝紅線）。
    const period = rest.period && typeof rest.period === 'object' ? (rest.period as { start?: unknown }) : undefined;
    const serviceDate = typeof period?.start === 'string' ? period.start : undefined;
    const existingExt = Array.isArray(rest.extension) ? rest.extension : [];
    out.extension = [...existingExt, ltc3EligibilityExtension(ltc3IntakeEligibility(serviceDate))];
    return out;
  }

  /** 給付：welfareStatus(福利身份)→併入 Coverage.type.coding(保留既有 type 其餘欄位/coding)；預設 status=active。 */
  private mapCoverage(input: Record<string, unknown>): Record<string, unknown> {
    const { welfareStatus, ...rest } = input as Record<string, unknown> & { welfareStatus?: unknown };
    const out: Record<string, unknown> = { status: 'active', ...rest };
    if (typeof welfareStatus === 'string' && welfareStatus !== '') {
      // Coverage.type 為單一 CodeableConcept(非陣列)：併入其 coding，不覆蓋既有。
      const existingType = rest.type && typeof rest.type === 'object' && !Array.isArray(rest.type)
        ? (rest.type as Record<string, unknown>)
        : {};
      const existingCoding = Array.isArray((existingType as { coding?: unknown }).coding)
        ? ((existingType as { coding: unknown[] }).coding)
        : [];
      out.type = { ...existingType, coding: [...existingCoding, { system: WELFARE_STATUS_SYSTEM, code: welfareStatus }] };
    }
    return out;
  }

  /** 共用寫入管線：去識別(含人員姓名亂碼) + 蓋租戶(夾帶他租戶→403) + patient-scope。回蓋好 resourceType 的資源。 */
  private prep(ctx: SmartContext, resourceType: string, input: Record<string, unknown>): FhirResource {
    const resource = { ...input, resourceType } as FhirResource;
    return this.writePipeline.prepare(ctx, resource);
  }

  private entry(fullUrl: string, resource: FhirResource, ifNoneExist: string): Record<string, unknown> {
    return {
      fullUrl,
      resource,
      request: { method: 'POST', url: (resource as Record<string, unknown>).resourceType, ifNoneExist },
    };
  }

  /**
   * 從 transaction-response Bundle 依型別收集資源 + created 旗標。
   * 🔴 Major(Codex)：資源可能缺 inline body(HAPI 僅回 location)→由 response.location 解析 Type/id；
   * created 由 response.status 是否 201 判定(201=新建、200=reuse/冪等命中)。
   */
  /** 嚴格取 FHIR 回應的 3 位狀態碼 (如 '201 Created'→'201')；非「3 位數後接空白/結尾」→ 回 ''。 */
  private statusCode(status: string): string {
    const m = status.trim().match(/^(\d{3})(?:\s|$)/);
    return m ? m[1] : '';
  }

  private collect(bundle: FhirResource): { byType: Record<string, FhirResource>; statusByType: Record<string, string> } {
    const byType: Record<string, FhirResource> = {};
    const statusByType: Record<string, string> = {};
    const entries = Array.isArray((bundle as Record<string, unknown>).entry)
      ? ((bundle as Record<string, unknown>).entry as Array<{ resource?: FhirResource; response?: { status?: string; location?: string } }>)
      : [];
    for (const e of entries) {
      const r = e?.resource;
      const loc = e?.response?.location;
      const status = String(e?.response?.status ?? '');
      let rt = r?.resourceType;
      let id = r?.id;
      if ((!rt || !id) && typeof loc === 'string') {
        const parts = loc.split('/');
        rt = rt ?? parts[0];
        id = id ?? parts[1];
      }
      if (rt && !byType[rt]) {
        const resource = r ?? ({ resourceType: rt, id } as FhirResource);
        if (id && !resource.id) (resource as { id?: string }).id = id;
        byType[rt] = resource;
        statusByType[rt] = status;
      }
    }
    return { byType, statusByType };
  }

  /**
   * 收集交易回應的「全部」資源(不依型別去重)，供同型別多筆(多個 RelatedPerson)逐筆 readback。
   * 與 collect() 同樣支援「僅 location、無 inline resource」的容錯(由 location 解析 Type/id)。
   */
  private allResources(bundle: FhirResource): FhirResource[] {
    const out: FhirResource[] = [];
    const entries = Array.isArray((bundle as Record<string, unknown>).entry)
      ? ((bundle as Record<string, unknown>).entry as Array<{ resource?: FhirResource; response?: { location?: string } }>)
      : [];
    for (const e of entries) {
      const r = e?.resource;
      const loc = e?.response?.location;
      let rt = r?.resourceType;
      let id = r?.id;
      if ((!rt || !id) && typeof loc === 'string') {
        const parts = loc.split('/');
        rt = rt ?? parts[0];
        id = id ?? parts[1];
      }
      if (!rt) continue;
      const resource = r ?? ({ resourceType: rt, id } as FhirResource);
      if (id && !resource.id) (resource as { id?: string }).id = id;
      out.push(resource);
    }
    return out;
  }
}
