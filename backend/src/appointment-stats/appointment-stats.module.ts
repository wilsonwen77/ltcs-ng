import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { AppointmentStatsController } from './appointment-stats.controller';

@Module({
  imports: [FhirModule],
  controllers: [AppointmentStatsController],
})
export class AppointmentStatsModule {}
