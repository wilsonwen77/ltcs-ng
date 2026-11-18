import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { EStampController } from './estamp.controller';

@Module({ imports: [FhirModule], controllers: [EStampController] })
export class EStampModule {}
