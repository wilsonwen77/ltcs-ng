import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { APP_CONFIG, AppConfig } from './config/configuration';
import { configureApp } from './app-setup';
import { assertFhirUpstream } from './config/fhir-upstream-guard';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  // 全域裝配集中於 configureApp (測試呼叫同一函式 → 零接線假綠)。
  configureApp(app);

  const config = app.get<AppConfig>(APP_CONFIG);
  // 🔴 上游守門：誤指非 FHIR 伺服器 (如 8080 member-local) → 拒啟動；未連通 (HAPI 未起) → 警告。
  const upstreamWarn = await assertFhirUpstream(config.fhir.baseUrl);
  if (upstreamWarn) new Logger('Bootstrap').warn(upstreamWarn);

  await app.listen(config.port);
  new Logger('Bootstrap').log(
    `LTCS-NG BFF listening on :${config.port} → FHIR ${config.fhir.baseUrl}`,
  );
}

void bootstrap();
