import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { MedicationAdministrationController } from './medication-administration.controller';

@Module({
  imports: [FhirModule],
  controllers: [MedicationAdministrationController],
})
export class MedicationAdministrationModule {}
