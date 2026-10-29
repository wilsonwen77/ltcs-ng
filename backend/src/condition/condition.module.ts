import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { ConditionController } from './condition.controller';

@Module({
  imports: [FhirModule],
  controllers: [ConditionController],
})
export class ConditionModule {}
