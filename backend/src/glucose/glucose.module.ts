import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { GlucoseController } from './glucose.controller';

@Module({
  imports: [FhirModule],
  controllers: [GlucoseController],
})
export class GlucoseModule {}
