import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { FallController } from './fall.controller';

@Module({
  imports: [FhirModule],
  controllers: [FallController],
})
export class FallModule {}
