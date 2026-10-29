import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { AllergyController } from './allergy.controller';

@Module({
  imports: [FhirModule],
  controllers: [AllergyController],
})
export class AllergyModule {}
