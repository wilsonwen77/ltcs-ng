import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { DashboardController } from './dashboard.controller';

@Module({
  imports: [FhirModule],
  controllers: [DashboardController],
})
export class DashboardModule {}
