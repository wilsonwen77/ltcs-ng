import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { ClassSpaceController } from './classspace.controller';

@Module({ imports: [FhirModule], controllers: [ClassSpaceController] })
export class ClassSpaceModule {}
