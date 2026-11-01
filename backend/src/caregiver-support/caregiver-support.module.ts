import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { CaregiverSupportController } from './caregiver-support.controller';

@Module({ imports: [FhirModule], controllers: [CaregiverSupportController] })
export class CaregiverSupportModule {}
