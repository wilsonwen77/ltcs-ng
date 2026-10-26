import { Module } from '@nestjs/common';
import { CarePlanController } from './careplan.controller';
import { FhirModule } from '../fhir/fhir.module';

/**
 * 照顧計畫聚合模組：POST /careplan/case 交易性原子建立 CarePlan+Goal+Task+CareTeam。
 * 共用 FhirModule 的 WritePipelineService 與 FHIR_CLIENT；TenantAuthzService 來自全域 TenantModule。
 */
@Module({
  imports: [FhirModule],
  controllers: [CarePlanController],
})
export class CarePlanModule {}
