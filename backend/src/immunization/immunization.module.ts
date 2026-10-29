import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { ImmunizationController } from './immunization.controller';

@Module({
  imports: [FhirModule],
  controllers: [ImmunizationController],
})
export class ImmunizationModule {}
