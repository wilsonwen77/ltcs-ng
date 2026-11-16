import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { ReportController } from './report.controller';

/**
 * 報表產生器模組（唯讀）。子包 A6。
 * 僅宣告 controller；授權（AuthModule）、租戶（TenantModule）、FHIR client 皆走全域模組。
 * 接線到 app.module 由控制 session 統一處理（本模組不自行改 app.module.ts）。
 */
@Module({ imports: [FhirModule], controllers: [ReportController] })
export class ReportModule {}
