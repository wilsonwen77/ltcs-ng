import { Global, Module } from '@nestjs/common';
import { TenantAuthzService } from './tenant-authz.service';

/** 全域租戶授權模組 (C-01 逐物件檢查)。 */
@Global()
@Module({
  providers: [TenantAuthzService],
  exports: [TenantAuthzService],
})
export class TenantModule {}
