import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { PainController } from './pain.controller';

@Module({
  imports: [FhirModule],
  controllers: [PainController],
})
export class PainModule {}
