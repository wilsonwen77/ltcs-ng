import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { HandoverController } from './handover.controller';

@Module({
  imports: [FhirModule],
  controllers: [HandoverController],
})
export class HandoverModule {}
