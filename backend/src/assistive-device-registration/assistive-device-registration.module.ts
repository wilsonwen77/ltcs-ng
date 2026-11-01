import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { AssistiveDeviceRegistrationController } from './assistive-device-registration.controller';
@Module({ imports: [FhirModule], controllers: [AssistiveDeviceRegistrationController] })
export class AssistiveDeviceRegistrationModule {}
