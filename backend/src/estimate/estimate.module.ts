import { Module } from '@nestjs/common';
import { EstimateController } from './estimate.controller';

/** 月帳單唯讀試算（/billing/estimate）。SmartAuthGuard 由全域 AuthModule 提供，無需額外 imports。 */
@Module({
  controllers: [EstimateController],
})
export class EstimateModule {}
