import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { BedAssignmentController } from './bed-assignment.controller';

@Module({
  imports: [FhirModule],
  controllers: [BedAssignmentController],
})
export class BedAssignmentModule {}
