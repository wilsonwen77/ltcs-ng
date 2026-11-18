import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { TransportModule } from '../src/transport/transport.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { VEHICLE_IDEMPOTENCY_SYSTEM, VEHICLE_KIND, VEHICLE_PLATE_SYSTEM, VEHICLE_TYPE_SYSTEM } from '../src/transport/transport.contract';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/** 種一筆已落地的交通車 Device（供跨租戶相依/列表隔離攻防）。 */
function vehicleDevice(id: string, plate: string, tenant: string): FhirResource {
  return {
    resourceType: 'Device', id,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    identifier: [{ system: VEHICLE_PLATE_SYSTEM, value: plate }],
    status: 'active', type: { coding: [{ system: VEHICLE_TYPE_SYSTEM, code: VEHICLE_KIND }] },
  } as FhirResource;
}
/** 下游回 type:'history' Bundle → 驗型別閘。 */
class HistoryStore extends FakeFhirStore { async search(): Promise<FhirResource> { return { resourceType: 'Bundle', type: 'history', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] }, entry: [] } as unknown as FhirResource; } }
/** 下游回 searchset 但 entry 非陣列 → 驗 entry 閘。 */
class MalformedStore extends FakeFhirStore { async search(): Promise<FhirResource> { return { resourceType: 'Bundle', type: 'searchset', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] }, entry: 'x' } as unknown as FhirResource; } }

async function boot(store: FakeFhirStore): Promise<INestApplication> {
  const ref = await Test.createTestingModule({ imports: [AppModule, TransportModule] }).overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = ref.createNestApplication(); await app.init(); return app;
}

describe('Transport vehicle master + simple schedule (facility-level)', () => {
  let app: INestApplication;
  beforeEach(async () => { app = await boot(new FakeFhirStore(false)); });
  afterEach(async () => app?.close());

  const auth = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Device.crs user/Basic.crs' } })}`;
  const vehicle = (body: Record<string, unknown> = {}, key = 'veh-1') => request(app.getHttpServer()).post('/transport-vehicles').set({ Authorization: auth, 'Idempotency-Key': key }).send({ licensePlate: 'ABC-1234', driver: '王駕駛', route: '北區路線', ...body });

  it('allow：建立車輛主檔＋冪等重放；readback 帶 vehicle type 與車牌 identifier', async () => {
    const first = await vehicle(); const replay = await vehicle();
    expect(first.status).toBe(201); expect(first.body.resource.resourceType).toBe('Device');
    expect(first.body.resource.type.coding[0]).toMatchObject({ system: VEHICLE_TYPE_SYSTEM, code: 'vehicle' });
    expect(first.body.resource.identifier.some((i: any) => i.system === VEHICLE_PLATE_SYSTEM && i.value === 'ABC-1234')).toBe(true);
    expect(replay.status).toBe(200); expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('🔴 冪等衝突：同 key 換 driver → 409', async () => {
    expect((await vehicle({ driver: '甲' }, 'veh-c')).status).toBe(201);
    const conflict = await vehicle({ driver: '乙' }, 'veh-c');
    expect(conflict.status).toBe(409); expect(conflict.body.code).toBe('LTCS-VEHICLE-409-IDEMPOTENCY-CONFLICT');
  });

  it('deny：缺車牌→400；缺 Device.c scope→403；patient-scope→403 CROSS-PATIENT', async () => {
    expect((await vehicle({ licensePlate: '' }, 'veh-x')).status).toBe(400);
    const noCreate = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Device.rs user/Basic.rs' } })}`;
    expect((await request(app.getHttpServer()).post('/transport-vehicles').set({ Authorization: noCreate, 'Idempotency-Key': 'veh-ns' }).send({ licensePlate: 'AAA-1' })).status).toBe(403);
    const fam = `Bearer ${mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1' })}`;
    const r = await request(app.getHttpServer()).post('/transport-vehicles').set({ Authorization: fam, 'Idempotency-Key': 'veh-fp' }).send({ licensePlate: 'AAA-2' });
    expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-PATIENT');
  });

  it('allow：建立簡易排班(使用日期＋預設當日個案)；readback 帶 useDate/vehicle', async () => {
    const v = await vehicle({}, 'veh-s'); const vehicleId = v.body.resource.id;
    const r = await request(app.getHttpServer()).post('/transport-vehicle-schedules').set({ Authorization: auth, 'Idempotency-Key': 'sch-1' }).send({ vehicleId, useDate: '2026-11-18', casePatientIds: ['pat-A1', 'pat-A1'] });
    expect(r.status).toBe(201); expect(r.body.resource.resourceType).toBe('Basic');
    expect(r.body.resource.extension.some((e: any) => e.valueDate === '2026-11-18')).toBe(true);
    expect(r.body.resource.extension.some((e: any) => e.valueString === vehicleId)).toBe(true);
  });

  it('dependency(排班)：vehicleId 不存在→400；跨租戶車輛→403 CROSS-TENANT', async () => {
    expect((await request(app.getHttpServer()).post('/transport-vehicle-schedules').set({ Authorization: auth, 'Idempotency-Key': 'sch-x' }).send({ vehicleId: 'veh-missing', useDate: '2026-11-18' })).status).toBe(400);
    const crossApp = await boot(new FakeFhirStore(false, [...SEED, vehicleDevice('veh-B', 'BBB-9', TENANT_B)]));
    try {
      const r = await request(crossApp.getHttpServer()).post('/transport-vehicle-schedules').set({ Authorization: auth, 'Idempotency-Key': 'sch-xt' }).send({ vehicleId: 'veh-B', useDate: '2026-11-18' });
      expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
    } finally { await crossApp.close(); }
  });

  it('list：只回本租戶車輛', async () => {
    await vehicle({}, 'veh-l');
    const r = await request(app.getHttpServer()).get('/transport-vehicles/active').set({ Authorization: auth });
    expect(r.status).toBe(200); expect(r.body.total).toBe(1); expect(r.body.entries[0].type.coding[0].code).toBe('vehicle');
  });

  it('list 租戶隔離：leaky 下游含 B 租戶車輛→403 CROSS-TENANT', async () => {
    const leaky = await boot(new FakeFhirStore(true, [...SEED, vehicleDevice('veh-B1', 'BBB-1', TENANT_B)]));
    try {
      const r = await request(leaky.getHttpServer()).get('/transport-vehicles/active').set({ Authorization: auth });
      expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
    } finally { await leaky.close(); }
  });

  it('🔴 dependency(list)：type:history→503；entry 非陣列→503', async () => {
    const h = await boot(new HistoryStore(false));
    try { expect((await request(h.getHttpServer()).get('/transport-vehicles/active').set({ Authorization: auth })).status).toBe(503); } finally { await h.close(); }
    const m = await boot(new MalformedStore(false));
    try { expect((await request(m.getHttpServer()).get('/transport-vehicles/active').set({ Authorization: auth })).status).toBe(503); } finally { await m.close(); }
  });
});
