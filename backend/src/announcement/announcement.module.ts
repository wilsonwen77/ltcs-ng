import { Module } from '@nestjs/common';
import { FhirModule } from '../fhir/fhir.module';
import { AnnouncementController } from './announcement.controller';

/**
 * 公告/訊息管理模組（Communication/LtcsAnnouncement）。import FhirModule 取 FHIR_CLIENT／WritePipeline／TenantAuthz；
 * 租戶／授權／設定由全域模組提供（AppModule 最後統一接線 /announcements 入口）。
 */
@Module({
  imports: [FhirModule],
  controllers: [AnnouncementController],
})
export class AnnouncementModule {}
