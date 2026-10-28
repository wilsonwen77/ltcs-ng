import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { MedicationRequestController } from './medication-request.controller';
import { MedicationModule } from '../medication/medication.module';

@Module({
  imports: [FhirModule, MedicationModule],
  controllers: [MedicationRequestController],
})
export class MedicationRequestModule {}
