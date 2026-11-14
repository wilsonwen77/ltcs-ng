import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { IncidentController } from './incident.controller';

/**
 * 意外模組（快捷捕捉層①＋事件編排層②）。
 * 單一 controller 同時承載 /incidents 快報與 /incidents/tasks 內部通知編排。
 */
@Module({
  imports: [FhirModule],
  controllers: [IncidentController],
})
export class IncidentModule {}
