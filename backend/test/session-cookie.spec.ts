import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';
import { loadConfig } from '../src/config/configuration';
import { buildCorsOptions } from '../src/config/cors';
import { configureApp } from '../src/app-setup';

/**
 * BFF httpOnly cookie session + Codex 複審後強化：
 * - httpOnly+Secure+SameSite=Strict、__Host- 前綴防 cookie tossing
 * - CSRF：Origin/Referer 閘門——FHIR cookie 寫入、以及 /auth/session、/auth/logout 皆須同源
 *   (防登入 CSRF/覆寫 session/登出 CSRF)；Bearer 服務客戶端與 GET 不受限
 * - CORS 白名單 (buildCorsOptions 純函式 + 真實 enableCors 接線測試)
 * - config 啟動驗證
 */
const COOKIE = '__Host-ltcs_session'; // 測試預設 secure=true → __Host- 前綴
const ALLOWED_ORIGIN = 'http://localhost:5173';

async function makeApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT)
    .useValue(new FakeFhirStore(false))
    .compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

function setCookieFor(res: request.Response, name: string): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  if (!raw) return undefined;
  return raw.find((c) => c.startsWith(`${name}=`));
}
function cookieValue(setCookie: string): string {
  const first = setCookie.split(';')[0];
  return first.slice(first.indexOf('=') + 1);
}

describe('BFF httpOnly cookie session', () => {
  let app: INestApplication;
  let readToken: string;
  let writeToken: string;
  beforeAll(async () => {
    app = await makeApp();
    readToken = mintToken({ tenant: TENANT_A, role: 'supervisor' });
    writeToken = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
  });
  afterAll(async () => app?.close());

  describe('POST /auth/session 建立 session', () => {
    it('有效 token + 合法 Origin → httpOnly+Secure+SameSite=Strict+__Host- cookie、回應不含 token', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/session')
        .set('Origin', ALLOWED_ORIGIN)
        .set({ Authorization: `Bearer ${readToken}` });
      expect([200, 201]).toContain(res.status);
      expect(res.body.authenticated).toBe(true);
      expect(res.body.tenant).toBe(TENANT_A);

      const sc = setCookieFor(res, COOKIE);
      expect(sc).toBeDefined();
      expect(sc!).toMatch(/HttpOnly/i);
      expect(sc!).toMatch(/Secure/i);
      expect(sc!).toMatch(/SameSite=Strict/i);
      expect(sc!).toMatch(/Path=\//i);
      expect(decodeURIComponent(cookieValue(sc!))).toBe(readToken);
      expect(JSON.stringify(res.body)).not.toContain(readToken);
    });

    it('🔴 登入 CSRF：非白名單 Origin 建立 session → 403 CSRF (不得覆寫 session)', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/session')
        .set('Origin', 'https://evil.example.com')
        .send({ token: readToken });
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CSRF-ORIGIN-REJECTED');
      expect(setCookieFor(res, COOKIE)).toBeUndefined();
    });

    it('無 Origin 建立 session → 403 CSRF (fail-closed)', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/session')
        .send({ token: readToken });
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CSRF-ORIGIN-REJECTED');
    });

    it('body.token(字串)+合法 Origin → 成功；body.token 非字串 → 403(不得 500)', async () => {
      const ok = await request(app.getHttpServer())
        .post('/auth/session').set('Origin', ALLOWED_ORIGIN).send({ token: readToken });
      expect([200, 201]).toContain(ok.status);

      const bad = await request(app.getHttpServer())
        .post('/auth/session').set('Origin', ALLOWED_ORIGIN).send({ token: { a: 1 } });
      expect(bad.status).toBe(403);
    });

    it('有效 Origin 但無效 token → 403、不設 cookie；完全無 token → 403 MISSING-TOKEN', async () => {
      const invalid = await request(app.getHttpServer())
        .post('/auth/session').set('Origin', ALLOWED_ORIGIN).set({ Authorization: 'Bearer not-a-jwt' });
      expect(invalid.status).toBe(403);
      expect(setCookieFor(invalid, COOKIE)).toBeUndefined();

      const none = await request(app.getHttpServer()).post('/auth/session').set('Origin', ALLOWED_ORIGIN);
      expect(none.status).toBe(403);
      expect(JSON.stringify(none.body)).toContain('MISSING-TOKEN');
    });
  });

  describe('guard 以 cookie 認證 (讀取)', () => {
    let cookie: string;
    beforeAll(async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/session').set('Origin', ALLOWED_ORIGIN).set({ Authorization: `Bearer ${readToken}` });
      cookie = `${COOKIE}=${cookieValue(setCookieFor(res, COOKIE)!)}`;
    });

    it('帶 cookie(無 Authorization) 讀 FHIR → 200', async () => {
      const res = await request(app.getHttpServer()).get('/fhir/Patient/pat-A1').set('Cookie', cookie);
      expect(res.status).toBe(200);
      expect(res.body.id).toBe('pat-A1');
    });
    it('既有 Authorization: Bearer 仍可讀 (服務客戶端相容)', async () => {
      const res = await request(app.getHttpServer())
        .get('/fhir/Patient/pat-A1').set({ Authorization: `Bearer ${readToken}` });
      expect(res.status).toBe(200);
    });
    it('無 cookie、無 Authorization → 403 MISSING-TOKEN', async () => {
      const res = await request(app.getHttpServer()).get('/fhir/Patient/pat-A1');
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('MISSING-TOKEN');
    });
    it('亂碼 cookie → 403 (驗章 fail-closed)', async () => {
      const res = await request(app.getHttpServer())
        .get('/fhir/Patient/pat-A1').set('Cookie', `${COOKIE}=garbage.token.value`);
      expect(res.status).toBe(403);
    });
  });

  describe('CSRF：cookie 認證 + 寫入方法 → Origin 閘門 (Major-1)', () => {
    let writeCookie: string;
    beforeAll(async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/session').set('Origin', ALLOWED_ORIGIN).set({ Authorization: `Bearer ${writeToken}` });
      writeCookie = `${COOKIE}=${cookieValue(setCookieFor(res, COOKIE)!)}`;
    });

    it('cookie 寫入 無 Origin → 403 CSRF-ORIGIN-REJECTED', async () => {
      const res = await request(app.getHttpServer())
        .post('/fhir/Patient').set('Cookie', writeCookie).send({ resourceType: 'Patient' });
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CSRF-ORIGIN-REJECTED');
    });
    it('cookie 寫入 非白名單 Origin → 403 CSRF', async () => {
      const res = await request(app.getHttpServer())
        .post('/fhir/Patient').set('Cookie', writeCookie).set('Origin', 'https://evil.example.com')
        .send({ resourceType: 'Patient' });
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CSRF-ORIGIN-REJECTED');
    });
    it('cookie 寫入 白名單 Origin → 2xx (放行)', async () => {
      const res = await request(app.getHttpServer())
        .post('/fhir/Patient').set('Cookie', writeCookie).set('Origin', ALLOWED_ORIGIN)
        .send({ resourceType: 'Patient' });
      expect([200, 201]).toContain(res.status);
    });
    it('cookie 寫入 合法 Referer(無 Origin) → 2xx (放行)', async () => {
      const res = await request(app.getHttpServer())
        .post('/fhir/Patient').set('Cookie', writeCookie).set('Referer', `${ALLOWED_ORIGIN}/app/patients`)
        .send({ resourceType: 'Patient' });
      expect([200, 201]).toContain(res.status); // 🔴 M3：明確斷言 2xx，避免 500 假綠
    });
    it('Bearer 寫入(服務客戶端) 無 Origin → 2xx (不受 CSRF 閘門)', async () => {
      const res = await request(app.getHttpServer())
        .post('/fhir/Patient').set({ Authorization: `Bearer ${writeToken}` }).send({ resourceType: 'Patient' });
      expect([200, 201]).toContain(res.status);
    });
    it('cookie 讀取(GET) 無 Origin → 200 (GET 非狀態變更)', async () => {
      const res = await request(app.getHttpServer()).get('/fhir/Patient/pat-A1').set('Cookie', writeCookie);
      expect(res.status).toBe(200);
    });
  });

  describe('GET /auth/session 復水', () => {
    let cookie: string;
    beforeAll(async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/session').set('Origin', ALLOWED_ORIGIN).set({ Authorization: `Bearer ${readToken}` });
      cookie = `${COOKIE}=${cookieValue(setCookieFor(res, COOKIE)!)}`;
    });

    it('有效 cookie → 200 {authenticated,tenant,scope,expiresAt,displayRole}、不含 token、no-store', async () => {
      const res = await request(app.getHttpServer()).get('/auth/session').set('Cookie', cookie);
      expect(res.status).toBe(200);
      expect(res.body.authenticated).toBe(true);
      expect(res.body.tenant).toBe(TENANT_A);
      expect(res.body.scope).toBeDefined();
      expect(res.body.expiresAt).toEqual(expect.any(Number));
      expect(res.body.displayRole).toBe('staff'); // user/*.rs → staff (UI-only)
      expect(JSON.stringify(res.body)).not.toContain(readToken); // 不含 token
      expect(String(res.headers['cache-control'] ?? '')).toMatch(/no-store/i); // 個資脈絡不得快取
    });

    it('壞 cookie + 好 Bearer → cookie 優先 → 401 (precedence 明確、與 guard 一致)', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/session')
        .set('Cookie', `${COOKIE}=garbage`)
        .set({ Authorization: `Bearer ${readToken}` });
      expect(res.status).toBe(401); // cookie 先被採用、驗證失敗 → 未登入
    });

    it('有效 Bearer 也可復水 → 200', async () => {
      const res = await request(app.getHttpServer()).get('/auth/session').set({ Authorization: `Bearer ${readToken}` });
      expect(res.status).toBe(200);
      expect(res.body.authenticated).toBe(true);
    });

    it('無 cookie/Bearer → 401 {authenticated:false} (非 403)', async () => {
      const res = await request(app.getHttpServer()).get('/auth/session');
      expect(res.status).toBe(401);
      expect(res.body.authenticated ?? res.body.message?.authenticated).toBe(false);
    });

    it('亂碼 cookie → 401 (未登入)', async () => {
      const res = await request(app.getHttpServer()).get('/auth/session').set('Cookie', `${COOKIE}=garbage`);
      expect(res.status).toBe(401);
    });

    it('patient-level token → displayRole=patient (UI-only)', async () => {
      const pTok = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs' } });
      const res = await request(app.getHttpServer()).get('/auth/session').set({ Authorization: `Bearer ${pTok}` });
      expect(res.status).toBe(200);
      expect(res.body.displayRole).toBe('patient');
    });
  });

  describe('POST /auth/logout 清除 cookie', () => {
    it('合法 Origin → 清除 session cookie (Max-Age=0 / 過期)', async () => {
      const res = await request(app.getHttpServer()).post('/auth/logout').set('Origin', ALLOWED_ORIGIN);
      expect([200, 201]).toContain(res.status);
      const sc = setCookieFor(res, COOKIE);
      expect(sc).toBeDefined();
      expect(/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(sc!)).toBe(true);
    });
    it('無 Origin → 403 CSRF (防登出 CSRF)', async () => {
      const res = await request(app.getHttpServer()).post('/auth/logout');
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).toContain('CSRF-ORIGIN-REJECTED');
    });
  });
});

describe('POST /auth/dev-token (dev-only 鑄造)', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await makeApp(); });
  afterAll(async () => app?.close());

  it('dev(NODE_ENV=development) → 200 回可用 token，且能換 /auth/session cookie', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const mint = await request(app.getHttpServer())
        .post('/auth/dev-token').send({ tenant: TENANT_A, scope: 'user/*.rs' });
      expect(mint.status).toBe(201);
      expect(typeof mint.body.token).toBe('string');
      const sess = await request(app.getHttpServer())
        .post('/auth/session').set('Origin', ALLOWED_ORIGIN).set({ Authorization: `Bearer ${mint.body.token}` });
      expect([200, 201]).toContain(sess.status);
      expect(sess.body.tenant).toBe(TENANT_A);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('🔴 M-3 故意違規：dev 也不得鑄 system/* scope → 403 (跨租戶主金鑰)', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const res = await request(app.getHttpServer())
        .post('/auth/dev-token').send({ tenant: TENANT_A, scope: 'system/*.rs' });
      expect(res.status).toBe(403);
    } finally {
      if (prev !== undefined) process.env.NODE_ENV = prev; else delete process.env.NODE_ENV;
    }
  });

  it('🔴 M-3 偽造 Host 不夠：供 Host: staging 但來源仍 loopback → 不被 Host 騙(放行鑄造)', async () => {
    // Codex r2：改綁「連線來源 IP=loopback」(不可偽造)，不信任 Host header。
    // supertest 自 loopback 連線 → 即使偽造 Host:staging 仍判為本機(放行)；證明防護不靠可偽造的 Host。
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const res = await request(app.getHttpServer())
        .post('/auth/dev-token').set('Host', 'staging.example.com').send({ tenant: TENANT_A, scope: 'user/*.rs' });
      expect(res.status).toBe(201); // loopback 來源 → 放行；Host 偽造無效
    } finally {
      if (prev !== undefined) process.env.NODE_ENV = prev; else delete process.env.NODE_ENV;
    }
  });

  it('🔴 prod(NODE_ENV=production) → 404 (鑄造端點絕不存在於 production)', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const res = await request(app.getHttpServer()).post('/auth/dev-token').send({ tenant: TENANT_A });
      expect(res.status).toBe(404);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('🔴 prod 硬否決：NODE_ENV=production 即使 DEV_TOKEN_ENABLED=true 仍 404 (flag 不可覆蓋)', async () => {
    const prev = process.env.NODE_ENV;
    const prevFlag = process.env.DEV_TOKEN_ENABLED;
    process.env.NODE_ENV = 'production';
    process.env.DEV_TOKEN_ENABLED = 'true';
    try {
      const res = await request(app.getHttpServer()).post('/auth/dev-token').send({ tenant: TENANT_A });
      expect(res.status).toBe(404);
    } finally {
      if (prev !== undefined) process.env.NODE_ENV = prev; else delete process.env.NODE_ENV;
      if (prevFlag !== undefined) process.env.DEV_TOKEN_ENABLED = prevFlag; else delete process.env.DEV_TOKEN_ENABLED;
    }
  });

  it('🔴 fail-closed：NODE_ENV 未設(忘了設) → 仍 404 (不得 fail-open)', async () => {
    const prev = process.env.NODE_ENV;
    const prevFlag = process.env.DEV_TOKEN_ENABLED;
    delete process.env.NODE_ENV;
    delete process.env.DEV_TOKEN_ENABLED;
    try {
      const res = await request(app.getHttpServer()).post('/auth/dev-token').send({ tenant: TENANT_A });
      expect(res.status).toBe(404);
    } finally {
      if (prev !== undefined) process.env.NODE_ENV = prev;
      if (prevFlag !== undefined) process.env.DEV_TOKEN_ENABLED = prevFlag;
    }
  });
});

describe('config 啟動驗證 (Minor-2)', () => {
  it('sameSite=none 且非 Secure → 拋錯 (拒絕不安全組合)', () => {
    expect(() => loadConfig({ SESSION_COOKIE_SAMESITE: 'none', SESSION_COOKIE_SECURE: 'false' })).toThrow();
  });
  it('非法 sameSite → 退回 strict (fail-safe)', () => {
    expect(loadConfig({ SESSION_COOKIE_SAMESITE: 'bogus' }).session.sameSite).toBe('strict');
  });
  it('secure 預設 → cookie 名帶 __Host- 前綴 (防 tossing)', () => {
    expect(loadConfig({}).session.cookieName).toBe('__Host-ltcs_session');
  });
  it('SESSION_COOKIE_SECURE=false(dev) → 無 __Host- 前綴', () => {
    expect(loadConfig({ SESSION_COOKIE_SECURE: 'false' }).session.cookieName).toBe('ltcs_session');
  });
});

describe('CORS 純函式 (Major-3)', () => {
  it('只允許白名單、不反射任意來源、credentials true', () => {
    const opts = buildCorsOptions(loadConfig({ CORS_ALLOWED_ORIGINS: 'http://localhost:5173,https://app.ltcs-ng.tw' }));
    expect(opts.credentials).toBe(true);
    expect(opts.origin).toEqual(['http://localhost:5173', 'https://app.ltcs-ng.tw']);
    expect((opts.origin as unknown) !== true).toBe(true);
  });
});

// 🔴 Major-3：用「與 main.ts 共用的 configureApp」裝配 app，證明正式啟動的 CORS 接線行為
// (非測試自行 enableCors → 若 configureApp 漏接 CORS，main.ts 與本測試會一起失敗)。
describe('CORS 接線 (共用 configureApp，Major-3)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(false)).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, loadConfig({ CORS_ALLOWED_ORIGINS: ALLOWED_ORIGIN })); // 與 main.ts 同一裝配函式
    await app.init();
  });
  afterAll(async () => app?.close());

  it('白名單 Origin → 回 Access-Control-Allow-Origin 為該來源 + credentials', async () => {
    const res = await request(app.getHttpServer()).get('/fhir/Patient/pat-A1').set('Origin', ALLOWED_ORIGIN);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });
  it('非白名單 Origin → 不回 Access-Control-Allow-Origin (不反射)', async () => {
    const res = await request(app.getHttpServer()).get('/fhir/Patient/pat-A1').set('Origin', 'https://evil.example.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
