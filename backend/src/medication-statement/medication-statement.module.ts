import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { MedicationStatementController } from './medication-statement.controller';
import { MedicationModule } from '../medication/medication.module';

@Module({
  imports: [FhirModule, MedicationModule],
  controllers: [MedicationStatementController],
})
export class MedicationStatementModule {}
