import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { AppointmentController } from './appointment.controller';

@Module({
  imports: [FhirModule],
  controllers: [AppointmentController],
})
export class AppointmentModule {}
