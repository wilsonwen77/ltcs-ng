import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { RepositionController } from './reposition.controller';

@Module({
  imports: [FhirModule],
  controllers: [RepositionController],
})
export class RepositionModule {}
