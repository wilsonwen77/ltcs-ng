import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { CareGoalController } from './caregoal.controller';

/**
 * CR-10 照顧服務計畫預設值主檔模組（care-goal）。
 * 相依：FhirModule 提供 FHIR_CLIENT ＋ WritePipelineService；TenantAuthzService/SmartAuthGuard 由全域模組供應。
 *
 * ℹ️ 主線接線（AppModule 註冊）＝integrationOwner/root-controller 範圍（不在本 writer allowedTargets）；
 *    本輪只建模組，接線另批次。
 */
@Module({
  imports: [FhirModule],
  controllers: [CareGoalController],
})
export class CareGoalModule {}
