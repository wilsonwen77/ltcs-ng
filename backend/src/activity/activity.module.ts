import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { ActivityController } from './activity.controller';

@Module({ imports: [FhirModule], controllers: [ActivityController] })
export class ActivityModule {}
