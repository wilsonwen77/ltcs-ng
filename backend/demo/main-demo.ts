/**
 * 🔵 DEMO-ONLY 後端啟動器（本機可試用）。
 *
 * 做法：載入「正式」AppModule（完整授權/路由/管線皆真），但把下游 FHIR 用戶端
 * 以記憶體 FakeFhirStore 覆寫（測試已用、無需真 HAPI）。不改任何 src 檔。
 *
 * 🔴 僅限本機 demo：
 *   - 需 NODE_ENV=development（啟用 /auth/dev-token，且僅 loopback 來源可達）。
 *   - 資料為記憶體，重啟即清空；純假資料。
 *   - 不連真 HAPI / 真 IdP / 真申報金流（皆延後）。
 *
 * 啟動（於 backend/ 目錄）：
 *   見 `demo/README-DEMO.md` 或 repo 根 `demo/` 的啟動腳本。
 */
import 'reflect-metadata';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app-setup';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { DemoFhirStore } from './demo-fhir-store';
import { DEMO_SEED } from './demo-seed';
import { NON_API_PATH } from './serve-routing';

async function bootstrap(): Promise<void> {
  const log = new Logger('DemoBootstrap');

  // 🔵 DEMO serve 模式（對外本機長駐用）：設 DEMO_SERVE_DIST=<frontend/dist 路徑> 時，
  //   後端以「同一 origin」同時靜態服務前端 production build（+SPA fallback），並把 Nest
  //   控制器掛 /api 前綴（對齊正式 build 的 API_BASE=/api），可綁 127.0.0.1 長駐。
  //   未設此環境變數＝維持原本 dev 兩服務行為（埠 3011 + vite 5173），行為不變。
  const serveDist = process.env.DEMO_SERVE_DIST ? path.resolve(process.env.DEMO_SERVE_DIST) : '';
  const serveMode = serveDist.length > 0;
  const apiBase = serveMode ? '/api' : '';
  const bindHost = process.env.DEMO_BIND_HOST ?? '127.0.0.1';

  // leaky=false：模擬正常 HAPI（依 _security 過濾）。seed=純假 demo 資料。
  // DemoFhirStore：延用 FakeFhirStore，只把新建 id 改純數字（對齊真 HAPI、通過前端 id 守衛）。
  const store = new DemoFhirStore(false, DEMO_SEED);

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT)
    .useValue(store)
    .compile();

  const app = moduleRef.createNestApplication({ bufferLogs: false });
  // 與正式啟動共用同一全域裝配（CORS 白名單等），確保 demo 行為貼近真實。
  configureApp(app);

  // 🔵 DEMO-ONLY scope 升級（純加檔、不改 src/前端）：
  //   前端 dev 登入固定要 `user/*.rs`（只讀搜尋），核心寫入流程（開案/評估/照護計畫/排班/
  //   床邊服務/交班）需要 create/update。為讓 demo「點得動整條流程」，此處只在
  //   `POST /auth/dev-token` 把 user 級唯讀 scope 升級為 user 級全權 `user/*.cruds`。
  //   僅本機 dev-token 路徑生效（正式環境該端點 404、且此 runner 不用於正式）。
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const express = require('express');
  const jsonParser = express.json();
  const httpInstance = app.getHttpAdapter().getInstance();

  if (serveMode) {
    // 全域 /api 前綴（只影響 Nest 控制器路由；下方 raw express 中介層自行帶前綴）。
    app.setGlobalPrefix('api');
    // 靜態服務前端 production build（index:false，交給下方 SPA fallback 回 index.html）。
    httpInstance.use(express.static(serveDist, { index: false, maxAge: '1h' }));
    log.log(`🔵 DEMO serve：同源靜態前端 = ${serveDist}（API 掛 /api 前綴）`);
  }

  httpInstance.use(`${apiBase}/auth/dev-token`, (req: any, res: any, next: () => void) => {
    jsonParser(req, res, () => {
      try {
        const sc = req.body?.scope;
        // 僅升級 user 級、且本身不含 system/*（system 永不鑄）。
        if (typeof sc === 'string' && /(^|\s)user\//.test(sc) && !/(^|\s)system\//.test(sc)) {
          req.body.scope = 'user/*.cruds';
        }
      } catch {
        /* 解析失敗交由下游控制器處理（fail-closed 不升級） */
      }
      next();
    });
  });

  // 🔵 DEMO-ONLY `/schedule` shim（純加檔）：
  //   前端排班頁 POST /schedule，但後端此契約「未實作」（schedule.ts 自註「worker-b 契約未定」）。
  //   為讓核心流程「排班」這一步在 demo 點得動，這裡提供最小 shim：
  //   驗證 session cookie（同一把 HS256 秘鑰）→ 以請求租戶在同一個 store 建 Appointment →
  //   回 { created, scheduleId }（前端僅需此形狀即可續走床邊服務）。
  //   ⚠️ 僅 demo：未走完整 SMART scope enforcement（真後端應實作正式 /schedule 控制器）。
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const jwt = require('jsonwebtoken');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { loadConfig } = require('../src/config/configuration');
  const cfg = loadConfig(process.env);
  const TENANT_SYSTEM = cfg.tenant.securitySystem;
  httpInstance.post(`${apiBase}/schedule`, (req: any, res: any) => {
    jsonParser(req, res, () => {
      void (async () => {
        try {
          const cookie: string = req.headers?.cookie ?? '';
          const m = cookie.match(/(?:^|;\s*)ltcs_session=([^;]+)/);
          if (!m) return res.status(401).json({ error: 'no session cookie' });
          let payload: any;
          try {
            payload = jwt.verify(decodeURIComponent(m[1]), cfg.smart.secret, { algorithms: [cfg.smart.alg] });
          } catch {
            return res.status(401).json({ error: 'invalid session' });
          }
          const tenant = payload?.tenant;
          if (typeof tenant !== 'string' || !tenant) return res.status(401).json({ error: 'no tenant in session' });
          const body = req.body ?? {};
          const appt = {
            resourceType: 'Appointment',
            meta: { security: [{ system: TENANT_SYSTEM, code: tenant }] },
            status: 'booked',
            description: typeof body.handover === 'string' && body.handover ? body.handover : '排班（demo）',
            start: body.date && body.startTime ? `${body.date}T${body.startTime}:00+08:00` : undefined,
            end: body.date && body.endTime ? `${body.date}T${body.endTime}:00+08:00` : undefined,
            supportingInformation: body.caseId ? [{ reference: `Patient/${body.caseId}` }] : undefined,
          } as any;
          const created = await store.create(tenant, 'Appointment', appt);
          return res.status(201).json({ created: true, scheduleId: created.id });
        } catch (e) {
          return res.status(500).json({ error: String((e as Error)?.message ?? e) });
        }
      })();
    });
  });

  if (serveMode) {
    // SPA fallback：非 /api 的 GET 一律回 index.html（前端路由由瀏覽器端處理）。
    // 靜態資產已由上方 express.static 先行回應；此處只接未命中的前端路由。
    httpInstance.get(NON_API_PATH, (_req: any, res: any) =>
      res.sendFile(path.join(serveDist, 'index.html')),
    );
  }

  const port = parseInt(process.env.PORT ?? '3001', 10);
  if (serveMode) {
    await app.listen(port, bindHost);
    log.log(`🔵 LTCS-NG DEMO（同源 SPA+API，記憶體 FHIR，純假資料）listening on http://${bindHost}:${port}`);
    log.log(`   健康點：GET http://${bindHost}:${port}/api/health`);
  } else {
    await app.listen(port);
    log.log(`🔵 LTCS-NG DEMO BFF（記憶體 FHIR，純假資料）listening on :${port}`);
    log.log(`   dev 登入：前端走 POST /auth/dev-token → /auth/session（僅本機 loopback）`);
  }
}

void bootstrap().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('[demo] 啟動失敗：', e);
  process.exit(1);
});
