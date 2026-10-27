import { Module } from '@nestjs/common';
import { FhirController } from './fhir.controller';
import { WritePipelineService } from './write-pipeline.service';
import { FHIR_CLIENT, HapiFhirClient } from './fhir-client.service';
import { MedicationModule } from '../medication/medication.module';

/** FHIR 代理模組：對外 /fhir 端點，內部用 HapiFhirClient (可於測試替換 FHIR_CLIENT)。 */
@Module({
  imports: [MedicationModule],
  controllers: [FhirController],
  providers: [
    { provide: FHIR_CLIENT, useClass: HapiFhirClient },
    WritePipelineService,
  ],
  exports: [FHIR_CLIENT, WritePipelineService],
})
export class FhirModule {}
