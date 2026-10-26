import { Module } from '@nestjs/common';
import { IntakeController } from './intake.controller';
import { FhirModule } from '../fhir/fhir.module';

/**
 * 開案聚合模組：POST /intake/case 交易性串接開案 (北極星「一次輸入、自動跑完」)。
 * 共用 FhirModule 的 WritePipelineService 與 FHIR_CLIENT；TenantAuthzService 來自全域 TenantModule。
 */
@Module({
  imports: [FhirModule],
  controllers: [IntakeController],
})
export class IntakeModule {}
