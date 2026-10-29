import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { EliminationController } from './elimination.controller';

@Module({
  imports: [FhirModule],
  controllers: [EliminationController],
})
export class EliminationModule {}
