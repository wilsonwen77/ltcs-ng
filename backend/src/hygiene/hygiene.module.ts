import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { HygieneController } from './hygiene.controller';

@Module({
  imports: [FhirModule],
  controllers: [HygieneController],
})
export class HygieneModule {}
