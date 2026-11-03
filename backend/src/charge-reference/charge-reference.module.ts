import { Module } from '@nestjs/common';
import { ChargeReferenceController } from './charge-reference.controller';

/** 規範即時查詢（唯讀）。SmartAuthGuard 由全域 AuthModule 提供，故無需額外 imports。 */
@Module({
  controllers: [ChargeReferenceController],
})
export class ChargeReferenceModule {}
