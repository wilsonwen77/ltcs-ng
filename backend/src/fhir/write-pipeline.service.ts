import { Injectable } from '@nestjs/common';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { SmartContext } from '../auth/smart-context';
import { hasPatientScope } from '../auth/scope';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { DeidentificationService } from '../deid/deidentification.service';
import { assertAssessmentValueInRange } from '../assessment/assessment-validation';
import { assertSafeReferences } from './reference-validation';
import { assertReportNoMoney } from './report-validation';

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
  ) {}

  prepare(ctx: SmartContext, body: FhirResource): FhirResource {
    // 🔴 Critical(Codex b5 + 控制中心裁示)：先統一強制「乾淨無歧義 reference」(解析器歧義根治)——
    // 置於 authz/去敏之前，確保後續租戶/病人/員工判定皆基於無穿越的 reference。所有寫入路徑共用。
    assertSafeReferences(body);
    // 🔴 資料完整性：評估 Observation 值域 runtime 驗證(越界→400)。所有寫入 choke point，非評估資源 no-op。
    assertAssessmentValueInRange(body);
    // 🔴 紅線：統計報表(Measure/MeasureReport)不得含金額(請款/給付屬紅線)。非報表型別 no-op。
    assertReportNoMoney(body);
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
}
