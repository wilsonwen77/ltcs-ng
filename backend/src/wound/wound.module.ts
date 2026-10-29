import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { WoundController } from './wound.controller';

@Module({
  imports: [FhirModule],
  controllers: [WoundController],
})
export class WoundModule {}
