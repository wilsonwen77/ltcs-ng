import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { RestraintController } from './restraint.controller';

@Module({
  imports: [FhirModule],
  controllers: [RestraintController],
})
export class RestraintModule {}
