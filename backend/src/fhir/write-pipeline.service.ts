import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { SmartContext } from '../auth/smart-context';
import { hasPatientScope } from '../auth/scope';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { DeidentificationService } from '../deid/deidentification.service';
import { FieldCryptoService } from '../deid/field-crypto.service';
import { EncryptTransformService } from '../deid/encrypt-transform.service';
import { PII_FIELD_POLICY } from '../deid/pii-policy';
import { assertAssessmentValueInRange } from '../assessment/assessment-validation';
import { assertSafeReferences } from './reference-validation';
import { assertReportNoMoney } from './report-validation';
import { MedicationMasterService } from '../medication/medication-master.service';
import { NHI_DRUG_CODE_SYSTEM } from '../medication/medication.contract';

const LEGACY_NHI_SYSTEMS = new Set([
  'https://nhi.gov.tw/CodeSystem/DrugCode',
  'https://ltcs-ng.tw/fhir/CodeSystem/NHIDrugCode',
]);

// 受控國家健保碼表的固定邏輯 id（與攔截器 MANAGED_TERMINOLOGY_ID 一致）。
// Codex 整合退修 Major #1：reserved 檢查須按「canonical url 或固定 id」任一命中，
// 封住「省略/更換 url、只靠 id 覆寫固定資源」的旁路（原本只按 url 擋）。
const NHI_DRUG_CODESYSTEM_ID = 'ltcs-NHIDrugCode';

/**
 * 寫入前處理管線 (FhirController 與 ClaimsController 共用，單一真相)：
 * 1) M3 去識別自由文字 → 2) 蓋可信租戶標籤(拒換/加他租戶) → 3) patient-level token 綁 launch patient。
 * 抽成服務避免兩個寫入者各自複製而漂移。
 */
@Injectable()
export class WritePipelineService {
  constructor(
    private readonly tenantAuthz: TenantAuthzService,
    private readonly deid: DeidentificationService,
    private readonly medicationMaster: MedicationMasterService,
    private readonly fieldCrypto: FieldCryptoService,
    private readonly encryptTransform: EncryptTransformService,
  ) {}

  prepare(ctx: SmartContext, body: FhirResource): FhirResource {
    // 🔴 Critical(Codex b5 + 控制中心裁示)：先統一強制「乾淨無歧義 reference」(解析器歧義根治)——
    // 置於 authz/去敏之前，確保後續租戶/病人/員工判定皆基於無穿越的 reference。所有寫入路徑共用。
    assertSafeReferences(body);
    // 🔴 資料完整性：評估 Observation 值域 runtime 驗證(越界→400)。所有寫入 choke point，非評估資源 no-op。
    assertAssessmentValueInRange(body);
    // 🔴 紅線：統計報表(Measure/MeasureReport)不得含金額(請款/給付屬紅線)。非報表型別 no-op。
    assertReportNoMoney(body);
    this.assertMedicationCodes(body);
    // 🔴 CR-18：PII 欄位（CR-13 身分證）改「加密保留」而非落地抹——於 deid 前處理：
    //   F5：拒客端自帶複合/加密形（只信服務自產信封）；啟用加密→密文信封＋盲索引（原值保留、可查）。
    //   加密後身分證＝密文/盲索引，deid 的自由文字去識別不會誤抹（非 TW-ID 樣式）。
    //   加密未啟用（dev 無 KEK）→ 不加密、退回既有 deid 去識別（national id 抹 [REDACTED-ID]），不破壞既有行為。
    this.encryptTransform.assertNoClientEnvelope(body, PII_FIELD_POLICY);
    if (this.fieldCrypto.enabled) {
      this.encryptTransform.encryptResourcePii(body, PII_FIELD_POLICY);
    }
    const deidentified = this.deid.deidentify(body);
    const stamped = this.tenantAuthz.stampWriteTenant(deidentified, ctx.tenant);
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      }
      this.tenantAuthz.enforcePatientScope(stamped, ctx.patient);
    }
    return stamped;
  }

  /**
   * 客戶端的 source/live 標記不可信。任何正式 FHIR 用藥 coding 都由伺服器以本地主檔複驗；
   * 只擋宣稱為健保碼的 coding，既有純文字用藥紀錄仍可保存。
   */
  private assertMedicationCodes(root: FhirResource): void {
    const visit = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      const object = node as Record<string, unknown>;
      if (
        object.resourceType === 'CodeSystem' &&
        (object.url === NHI_DRUG_CODE_SYSTEM || object.id === NHI_DRUG_CODESYSTEM_ID)
      ) {
        throw new BadRequestException({
          code: 'LTCS-MED-400-NHI-CODESYSTEM-RESERVED',
          message: '健保藥品 CodeSystem 為受控術語資產，不得經泛用 FHIR 寫入路由建立或覆寫（固定 id 或 canonical 任一命中即拒）',
        });
      }
      // 不使用資源型別白名單：FHIR 可在 MedicationDispense、Bundle、contained 等多處攜帶 Coding，
      // Identifier 也可能以 system+value 宣稱為健保碼。任何位置只要使用 canonical 就必須複驗。
      this.validateClaimedNhiCode(object);
      Object.values(object).forEach(visit);
    };
    visit(root);
  }

  private validateClaimedNhiCode(candidate: Record<string, unknown>): void {
    const system = typeof candidate.system === 'string' ? candidate.system : '';
    if (LEGACY_NHI_SYSTEMS.has(system)) {
      throw new BadRequestException({
        code: 'LTCS-MED-400-NHI-SYSTEM-MISMATCH',
        message: `健保藥品碼只能使用 ${NHI_DRUG_CODE_SYSTEM}`,
      });
    }
    if (system !== NHI_DRUG_CODE_SYSTEM) return;
    const hasOwn = (key: string): boolean => Object.prototype.hasOwnProperty.call(candidate, key);
    const claimedCodes: unknown[] = [];
    if (hasOwn('code')) claimedCodes.push(candidate.code);
    else if (hasOwn('value')) claimedCodes.push(candidate.value);
    // ValueSet.compose.include 可合法只寫 system 表示整套碼；若列 concept 才逐碼複驗。
    if (Array.isArray(candidate.concept)) {
      for (const concept of candidate.concept) {
        if (concept && typeof concept === 'object') claimedCodes.push((concept as Record<string, unknown>).code);
      }
    }
    if (claimedCodes.length === 0) return;
    if (!this.medicationMaster.isReady()) {
      throw new ServiceUnavailableException({
        code: 'LTCS-MED-503-MASTER-UNAVAILABLE',
        message: '藥品主檔尚未就緒，拒絕寫入健保藥品碼',
      });
    }
    for (const rawCode of claimedCodes) {
      const code = typeof rawCode === 'string' ? rawCode.trim() : '';
      if (!code || !this.medicationMaster.getByCode(code)) {
        throw new BadRequestException({
          code: 'LTCS-MED-400-UNKNOWN-NHI-CODE',
          message: '健保藥品碼不存在或目前未生效',
        });
      }
    }
  }
}
