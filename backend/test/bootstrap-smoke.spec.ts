import { NestFactory } from '@nestjs/core';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app-setup';

/**
 * Bootstrap 冒煙測試 (回歸守門)。
 * 呼叫「與 main.ts 完全相同」的裝配路徑：NestFactory.create(AppModule) → configureApp(app) → init。
 * configureApp 是唯一的全域裝配點，故任何日後加入會崩的全域設定(如未裝依賴的 ValidationPipe)
 * 都會讓本測試在此崩潰、被擋下 (消除「測試複刻 main 卻未涵蓋 main 實際設定」的假綠)。
 *
 * 背景：原 main.ts 的 global ValidationPipe 因專案未裝 class-validator，一建構即 process.exit
 * 使正式啟動崩潰 (Codex/Lane-B 發現)；已移除並集中裝配於 configureApp。
 */
describe('bootstrap 冒煙 (正式裝配路徑不崩)', () => {
  let app: INestApplication | undefined;
  afterAll(async () => {
    await app?.close();
  });

  it('NestFactory.create(AppModule) + configureApp(app) + init → 不丟例外、順利啟動', async () => {
    await expect(
      (async () => {
        app = await NestFactory.create(AppModule, { logger: false });
        configureApp(app); // 與 main.ts 同一裝配 (內部自取 APP_CONFIG)
        await app.init();
      })(),
    ).resolves.toBeUndefined();
    expect(app).toBeDefined();
  }, 30000);

  // 接線守門：phrase/announcement/estamp/classspace 四模組已掛載。
  // 用各 controller 真實的 GET 路由（class-space/e-stamp 的 GET 在 /active 子路徑）；
  // 無 token→SmartAuthGuard 回 401（非 404＝路由已掛載）。
  it.each(['/phrases', '/announcements', '/class-spaces/active', '/e-stamps/active'])(
    '路由 %s 已掛載（非 404）',
    async (path) => {
      expect(app).toBeDefined();
      const r = await request(app!.getHttpServer()).get(path);
      expect(r.status).not.toBe(404);
    },
  );
});
