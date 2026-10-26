import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, loadConfig } from '../config/configuration';
import { SmartTokenService } from './smart-token.service';
import { SmartAuthGuard } from './smart-auth.guard';
import { SessionController } from './session.controller';
import { DevTokenController } from './dev-token.controller';

/**
 * 全域授權模組：提供 APP_CONFIG、SMART token 驗證與守門，及 BFF session 端點。
 * 設為 Global 讓 fhir 模組與測試可直接注入。
 * DevTokenController 僅 dev 生效 (prod 一律 404)。
 */
@Global()
@Module({
  controllers: [SessionController, DevTokenController],
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig() },
    SmartTokenService,
    SmartAuthGuard,
  ],
  exports: [APP_CONFIG, SmartTokenService, SmartAuthGuard],
})
export class AuthModule {}
