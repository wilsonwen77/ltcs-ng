import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { VitalSignsController } from './vital-signs.controller';

@Module({
  imports: [FhirModule],
  controllers: [VitalSignsController],
})
export class VitalSignsModule {}
