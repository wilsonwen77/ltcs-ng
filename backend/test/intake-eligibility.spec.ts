import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import {
  LTC3_INTAKE_ELIGIBILITY_EXTENSION,
  ltc3IntakeEligibility,
} from '../src/intake/intake-eligibility.contract';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';

/**
 * 長照3.0 intake 資格放寬（參數化、以生效日選版本）。
 * 依據 SPEC-BASELINE v2.4 §長照3.0 / MODULE-MATRIX §1.5c。
 * 單元：三放寬旗標以生效日（2025-09-01）為界 allow/deny；
 * 整合：intake 不得因外籍看護擋社區式、年輕型失智/PAC 無年齡限皆可開案，且 EpisodeOfCare 記錄已套用旗標。
 * 🔴 僅資格旗標、無金額/額度（四包錢＝紅線）。
 */
describe('長照3.0 intake 資格放寬（參數化）', () => {
  describe('單元：ltc3IntakeEligibility 以生效日選版本', () => {
    it('生效日（含）起 → 三放寬旗標全 true', () => {
      expect(ltc3IntakeEligibility('2025-09-01')).toEqual({
        youngOnsetDementiaNoAgeFloor: true,
        pacNoAgeLimit: true,
        foreignCaregiverMayUseCommunity: true,
      });
      expect(ltc3IntakeEligibility('2030-01-01').foreignCaregiverMayUseCommunity).toBe(true);
    });

    it('生效日前（舊制）→ 三放寬旗標全 false', () => {
      expect(ltc3IntakeEligibility('2025-08-31')).toEqual({
        youngOnsetDementiaNoAgeFloor: false,
        pacNoAgeLimit: false,
        foreignCaregiverMayUseCommunity: false,
      });
    });

    it('省略/空/無法解析日期 → 省略以當下（現為 2026，已生效）；無法解析維持舊制 false', () => {
      expect(ltc3IntakeEligibility().pacNoAgeLimit).toBe(true); // 當下 2026
      expect(ltc3IntakeEligibility('').pacNoAgeLimit).toBe(true); // 空→當下
      expect(ltc3IntakeEligibility('not-a-date').pacNoAgeLimit).toBe(false); // 無法解析→舊制
    });
  });

  describe('整合：POST /intake/case 套用放寬（不擋、記錄旗標）', () => {
    let app: INestApplication;
    beforeEach(async () => {
      const store = new FakeFhirStore(false, []);
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(FHIR_CLIENT).useValue(store)
        .compile();
      app = moduleRef.createNestApplication();
      await app.init();
    });
    afterEach(async () => app?.close());

    const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
    const postCase = (key: string, body: object) =>
      request(app.getHttpServer()).post('/intake/case')
        .set({ Authorization: `Bearer ${supA()}` }).set('Idempotency-Key', key).send(body);
    const eocOf = (r: { body: { resources: Array<{ resourceType: string }> } }) =>
      r.body.resources.find((x) => x.resourceType === 'EpisodeOfCare') as Record<string, any>;
    const flag = (eoc: Record<string, any>, key: string) => {
      const ext = (eoc.extension ?? []).find((e: { url?: string }) => e.url === LTC3_INTAKE_ELIGIBILITY_EXTENSION);
      return (ext?.extension ?? []).find((e: { url?: string }) => e.url === key)?.valueBoolean;
    };

    it('外籍看護家庭 + 社區式服務 → 201（intake 不得因已聘外籍看護直接擋社區式）', async () => {
      const r = await postCase('ltc3-foreign-community', {
        patient: { name: [{ text: '陳阿嬤' }], extension: [{ url: 'https://ltcs-ng.tw/fhir/foreign-caregiver', valueBoolean: true }] },
        episodeOfCare: { cmsLevel: 'CMS-2', serviceType: 'day-care', period: { start: '2026-11-03' } },
      });
      expect(r.status).toBe(201); // 不被擋
      expect(flag(eocOf(r), 'foreignCaregiverMayUseCommunity')).toBe(true);
    });

    it('年輕型失智（低齡、無 50 歲年齡限）→ 201 並記錄 youngOnsetDementiaNoAgeFloor', async () => {
      const r = await postCase('ltc3-young-dementia', {
        patient: { name: [{ text: '年輕失智個案' }], birthDate: '1985-01-01' }, // 40 餘歲 <50
        episodeOfCare: { cmsLevel: 'CMS-3', period: { start: '2026-11-03' } },
      });
      expect(r.status).toBe(201);
      expect(flag(eocOf(r), 'youngOnsetDementiaNoAgeFloor')).toBe(true);
    });

    it('PAC（無年齡限）→ 201 並記錄 pacNoAgeLimit；生效日前服務日 → 舊制 false', async () => {
      const now = await postCase('ltc3-pac-now', {
        patient: { name: [{ text: 'PAC 個案' }] },
        episodeOfCare: { serviceType: 'pac', period: { start: '2026-11-03' } },
      });
      expect(now.status).toBe(201);
      expect(flag(eocOf(now), 'pacNoAgeLimit')).toBe(true);
      // 服務發生日早於長照3.0 生效日 → 旗標維持舊制 false（以生效日選版本）
      const legacy = await postCase('ltc3-pac-legacy', {
        patient: { name: [{ text: '舊制個案' }] },
        episodeOfCare: { serviceType: 'pac', period: { start: '2024-01-01' } },
      });
      expect(legacy.status).toBe(201);
      expect(flag(eocOf(legacy), 'pacNoAgeLimit')).toBe(false);
    });
  });
});
