import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { LocationController } from './location.controller';

@Module({
  imports: [FhirModule],
  controllers: [LocationController],
})
export class LocationModule {}
