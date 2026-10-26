import { Module } from '@nestjs/common';
import { ClaimsController } from './claims.controller';
import { FhirModule } from '../fhir/fhir.module';

/** 申報台帳模組：下游申報端點 (idempotencyKey 原子去重)。共用 FhirModule 的 WritePipelineService 與 FHIR_CLIENT。 */
@Module({
  imports: [FhirModule],
  controllers: [ClaimsController],
})
export class ClaimsModule {}
