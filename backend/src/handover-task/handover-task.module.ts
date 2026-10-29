import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { HandoverTaskController } from './handover-task.controller';

@Module({
  imports: [FhirModule],
  controllers: [HandoverTaskController],
})
export class HandoverTaskModule {}
