import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { ComplaintController } from './complaint.controller';

/**
 * 申訴模組（Task/LtcsComplaint）。import FhirModule 取 FHIR_CLIENT／WritePipeline；
 * 租戶／授權／設定由全域模組提供（AppModule 最後統一接線 /complaints 入口）。
 */
@Module({
  imports: [FhirModule],
  controllers: [ComplaintController],
})
export class ComplaintModule {}
