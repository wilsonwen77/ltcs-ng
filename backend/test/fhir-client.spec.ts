import { ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { HapiFhirClient } from '../src/fhir/fhir-client.service';
import { loadConfig } from '../src/config/configuration';
import { assertFhirUpstream, checkFhirUpstream } from '../src/config/fhir-upstream-guard';
import { FhirUnavailableException } from '../src/common/authz-error';

/**
 * HapiFhirClient.conditionalCreate 狀態處理直接回歸 (Codex Minor)：
 * 只有 201(新建)/200(去重命中) 成功；412(多筆命中)/其他 4xx 必須丟錯，不得當 created:false 遮蔽。
 */
describe('HapiFhirClient.conditionalCreate 狀態處理', () => {
  const client = new HapiFhirClient(loadConfig({}));
  const origFetch = global.fetch;
  // URL-aware：/metadata 回 FHIR CapabilityStatement (通過 ensureVerified 上游守門)，其餘回受測狀態。
  const stub = (status: number, body = '{"resourceType":"Communication","id":"x1"}') => {
    (global as any).fetch = jest.fn((url: string) =>
      url.endsWith('/metadata')
        ? Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) })
        : Promise.resolve({ ok: status < 400, status, text: async () => body }),
    );
  };
  afterEach(() => {
    (global as any).fetch = origFetch;
  });

  it('201 → created:true', async () => {
    stub(201);
    const r = await client.conditionalCreate('tenant-A', 'Communication', { resourceType: 'Communication' }, 'identifier=s|k');
    expect(r.created).toBe(true);
  });

  it('200 → created:false (去重命中)', async () => {
    stub(200);
    const r = await client.conditionalCreate('tenant-A', 'Communication', { resourceType: 'Communication' }, 'identifier=s|k');
    expect(r.created).toBe(false);
  });

  it('🔴 412 (多筆命中) → 丟錯，不得當 created:false 遮蔽', async () => {
    stub(412, '{"resourceType":"OperationOutcome"}');
    await expect(
      client.conditionalCreate('tenant-A', 'Communication', { resourceType: 'Communication' }, 'identifier=s|k'),
    ).rejects.toThrow();
  });

  it('🔴 400 其他 4xx → 丟錯', async () => {
    stub(400, '{"resourceType":"OperationOutcome"}');
    await expect(
      client.conditionalCreate('tenant-A', 'Communication', { resourceType: 'Communication' }, 'identifier=s|k'),
    ).rejects.toThrow();
  });

  it('🔴 Major(Codex S4)：200 但 body 為 OperationOutcome → 丟錯 (不得當成功建立的資源)', async () => {
    stub(200, '{"resourceType":"OperationOutcome"}');
    await expect(
      client.conditionalCreate('tenant-A', 'Communication', { resourceType: 'Communication' }, 'identifier=s|k'),
    ).rejects.toBeInstanceOf(FhirUnavailableException);
  });
});

/**
 * read 狀態映射回歸 (Lane-p0/整合回歸)：跨租戶/查無「絕不映成 5xx」。
 * 403→乾淨客端 403、404→404；僅「我方出站認證失敗」401→503。
 */
describe('HapiFhirClient.read 狀態映射 (跨租戶/查無不得 5xx)', () => {
  const client = new HapiFhirClient(loadConfig({}));
  const origFetch = global.fetch;
  const stub = (status: number, body = '{"resourceType":"OperationOutcome"}') => {
    (global as any).fetch = jest.fn((url: string) =>
      url.endsWith('/metadata')
        ? Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) })
        : Promise.resolve({ ok: status < 400, status, text: async () => body }),
    );
  };
  afterEach(() => { (global as any).fetch = origFetch; });

  it('HAPI 403 (跨租戶/scope) → ForbiddenException 403 (非 5xx)', async () => {
    stub(403);
    const err = await client.read('tenant-B', 'Flag', 'a-id').catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getStatus()).toBe(403);
  });

  it('HAPI 404 (partition 查無) → NotFoundException 404 (非 5xx)', async () => {
    stub(404);
    const err = await client.read('tenant-B', 'Flag', 'a-id').catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).getStatus()).toBe(404);
  });

  it('HAPI 401 (我方出站 token 被拒) → FhirUnavailableException 503 (fail-closed)', async () => {
    stub(401, '缺少 Bearer token'); // 非 JSON body 也須穩定映射
    const err = await client.read('tenant-A', 'Flag', 'x').catch((e) => e);
    expect(err).toBeInstanceOf(FhirUnavailableException);
    expect((err as FhirUnavailableException).getStatus()).toBe(503); // Minor(Codex)：斷言實際狀態 503
  });

  it('HAPI 410 Gone (版本化軟刪後讀取) → GoneException 410 (非 5xx)', async () => {
    stub(410);
    const err = await client.read('tenant-A', 'Flag', 'deleted-id').catch((e) => e);
    expect(err).toBeInstanceOf(GoneException);
    expect((err as GoneException).getStatus()).toBe(410);
  });

  it('delete 回 410 Gone (資源已刪) → 視為冪等成功 (不丟錯)', async () => {
    stub(410);
    await expect(client.delete('tenant-A', 'Organization', 'gone-id')).resolves.toBeUndefined();
  });
});

/**
 * 上游 FHIR 守門 (Lane-I landmine)：誤指非 FHIR(member-local:8080) → 拒啟動；連不到 → 警告不擋；FHIR → 放行。
 */
const okFetch = () => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
const memberLocalFetch = () => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ app: 'member-local', users: [] }) });
const htmlFetch = () => Promise.resolve({ ok: true, status: 200, text: async () => '<html>member login</html>' });
const downFetch = () => Promise.reject(Object.assign(new Error('ECONNREFUSED'), { name: 'ECONNREFUSED' }));

describe('checkFhirUpstream', () => {
  it('FHIR CapabilityStatement → ok+reachable', async () => {
    const r = await checkFhirUpstream('http://x:8081/fhir', okFetch as any);
    expect(r.ok).toBe(true);
    expect(r.reachable).toBe(true);
  });
  it('連得到但非 FHIR (member-local JSON) → reachable、ok:false', async () => {
    const r = await checkFhirUpstream('http://x:8080/fhir', memberLocalFetch as any);
    expect(r.reachable).toBe(true);
    expect(r.ok).toBe(false);
  });
  it('連得到但 HTML (非 JSON) → reachable、ok:false', async () => {
    const r = await checkFhirUpstream('http://x:8080/fhir', htmlFetch as any);
    expect(r.reachable).toBe(true);
    expect(r.ok).toBe(false);
  });
  it('連不到 → reachable:false', async () => {
    const r = await checkFhirUpstream('http://x:9999/fhir', downFetch as any);
    expect(r.reachable).toBe(false);
  });
  it('404 但 body 像 CapabilityStatement → ok:false (須 2xx)', async () => {
    const f = () => Promise.resolve({ ok: false, status: 404, text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
    const r = await checkFhirUpstream('http://x:8080/fhir', f as any);
    expect(r.ok).toBe(false);
  });
  it('CapabilityStatement 但缺 fhirVersion → ok:false (降低偽裝風險)', async () => {
    const f = () => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'CapabilityStatement' }) });
    const r = await checkFhirUpstream('http://x:8080/fhir', f as any);
    expect(r.ok).toBe(false);
  });
});

/** Gate#6：HapiFhirClient.exportNdjson 的 async Bulk Data 流程 (kick-off→poll→download→合併)。 */
describe('HapiFhirClient.exportNdjson async Bulk Data', () => {
  const origFetch = global.fetch;
  afterEach(() => { (global as any).fetch = origFetch; });
  const hdr = (map: Record<string, string>) => ({ get: (k: string) => map[k.toLowerCase()] ?? null });

  it('kick-off(202+Content-Location) → poll(202→200 manifest) → download → 合併 NDJSON', async () => {
    let pollCount = 0;
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
      if (url.includes('$export')) return Promise.resolve({ ok: true, status: 202, headers: hdr({ 'content-location': 'http://hapi/poll/1', 'content-type': 'application/fhir+json' }), text: async () => '' });
      if (url.includes('/poll/')) {
        pollCount += 1;
        return pollCount < 2
          ? Promise.resolve({ ok: true, status: 202, headers: hdr({}), text: async () => '' })
          : Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ output: [{ type: 'Patient', url: 'http://hapi/dl/1' }, { type: 'Patient', url: 'http://hapi/dl/2' }] }) });
      }
      if (url.includes('/dl/1')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+ndjson' }), text: async () => '{"resourceType":"Patient","id":"p1"}' });
      if (url.includes('/dl/2')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+ndjson' }), text: async () => '{"resourceType":"Patient","id":"p2"}' });
      return Promise.resolve({ ok: true, status: 200, headers: hdr({}), text: async () => '{}' });
    });
    const c = new HapiFhirClient(loadConfig({}));
    const ndjson = await c.exportNdjson('tenant-A', 'Patient/$export');
    const lines = ndjson.split('\n').filter((l) => l.trim());
    expect(lines.length).toBe(2); // 兩個 output 檔合併
    expect(ndjson).toContain('p1');
    expect(ndjson).toContain('p2');
    expect(pollCount).toBe(2); // 202→再 poll→200
  });

  it('kick-off 回非 202/非 ndjson(如 400 not-supported) → 丟 503 (不外送)', async () => {
    (global as any).fetch = jest.fn((url: string) =>
      url.endsWith('/metadata')
        ? Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) })
        : Promise.resolve({ ok: false, status: 400, headers: hdr({ 'content-type': 'application/fhir+ndjson' }), text: async () => '<OperationOutcome/>' }),
    );
    const c = new HapiFhirClient(loadConfig({}));
    await expect(c.exportNdjson('tenant-A', 'Patient/$export')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('同步伺服器(200 + ndjson)直接回 → 不走 poll', async () => {
    (global as any).fetch = jest.fn((url: string) =>
      url.endsWith('/metadata')
        ? Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) })
        : Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+ndjson' }), text: async () => '{"resourceType":"Patient","id":"sync1"}' }),
    );
    const c = new HapiFhirClient(loadConfig({}));
    const out = await c.exportNdjson('tenant-A', 'Patient/$export');
    expect(out).toContain('sync1');
  });

  it('poll 回 500 → 丟 503', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
      if (url.includes('$export')) return Promise.resolve({ ok: true, status: 202, headers: hdr({ 'content-location': 'http://hapi/poll/err' }), text: async () => '' });
      return Promise.resolve({ ok: false, status: 500, headers: hdr({}), text: async () => 'err' });
    });
    const c = new HapiFhirClient(loadConfig({}));
    await expect(c.exportNdjson('tenant-A', 'Patient/$export')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('manifest 是 OperationOutcome(失敗) → 丟 503 (非空白成功)', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
      if (url.includes('$export')) return Promise.resolve({ ok: true, status: 202, headers: hdr({ 'content-location': 'http://hapi/poll/oo' }), text: async () => '' });
      return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'OperationOutcome' }) });
    });
    const c = new HapiFhirClient(loadConfig({}));
    await expect(c.exportNdjson('tenant-A', 'Patient/$export')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('download 回 4xx → 丟 503 (不把錯誤當資料)', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
      if (url.includes('$export')) return Promise.resolve({ ok: true, status: 202, headers: hdr({ 'content-location': 'http://hapi/poll/dl' }), text: async () => '' });
      if (url.includes('/poll/')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ output: [{ url: 'http://hapi/dl/bad' }] }) });
      return Promise.resolve({ ok: false, status: 403, headers: hdr({}), text: async () => 'forbidden' });
    });
    const c = new HapiFhirClient(loadConfig({}));
    await expect(c.exportNdjson('tenant-A', 'Patient/$export')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('manifest 200 但無 output[] 陣列 → 丟 503 (非空白成功)', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
      if (url.includes('$export')) return Promise.resolve({ ok: true, status: 202, headers: hdr({ 'content-location': 'http://hapi/poll/noout' }), text: async () => '' });
      return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ transactionTime: '2026-01-01', request: 'x' }) }); // 無 output
    });
    const c = new HapiFhirClient(loadConfig({}));
    await expect(c.exportNdjson('tenant-A', 'Patient/$export')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🔴 Major(r2)：manifest output 項缺 url → 丟 503 (不得靜默跳過偽裝空白成功)', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
      if (url.includes('$export')) return Promise.resolve({ ok: true, status: 202, headers: hdr({ 'content-location': 'http://hapi/poll/nourl' }), text: async () => '' });
      return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ output: [{ type: 'Patient' }] }) }); // 項缺 url
    });
    const c = new HapiFhirClient(loadConfig({}));
    await expect(c.exportNdjson('tenant-A', 'Patient/$export')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🔴 Major(r2)：download 回 200 但非 NDJSON 且 body 是 OperationOutcome → 丟 503 (不把錯誤當資料)', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });
      if (url.includes('$export')) return Promise.resolve({ ok: true, status: 202, headers: hdr({ 'content-location': 'http://hapi/poll/dloo' }), text: async () => '' });
      if (url.includes('/poll/')) return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ output: [{ url: 'http://hapi/dl/oo' }] }) });
      return Promise.resolve({ ok: true, status: 200, headers: hdr({ 'content-type': 'application/fhir+json' }), text: async () => JSON.stringify({ resourceType: 'OperationOutcome' }) });
    });
    const c = new HapiFhirClient(loadConfig({}));
    await expect(c.exportNdjson('tenant-A', 'Patient/$export')).rejects.toBeInstanceOf(FhirUnavailableException);
  });
});

/** 🔴 Critical：HapiFhirClient 未確認上游為 FHIR 前，封鎖 FHIR 操作 (TOCTOU 防護)。 */
describe('HapiFhirClient ensureVerified 封鎖非 FHIR 上游', () => {
  const origFetch = global.fetch;
  afterEach(() => { (global as any).fetch = origFetch; });

  it('上游是 member-local(非 FHIR) → read/create 擲 503，且「真操作零次請求」(封鎖流量)', async () => {
    const fn = jest.fn((url: string) =>
      url.endsWith('/metadata')
        ? Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ app: 'member-local' }) })
        : Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'Patient', id: 'leak' }) }),
    );
    (global as any).fetch = fn;
    const c = new HapiFhirClient(loadConfig({}));
    // 擲 FhirUnavailableException (503)
    const err = await c.read('tenant-A', 'Patient', 'x').catch((e) => e);
    expect(err).toBeInstanceOf(FhirUnavailableException);
    expect((err as FhirUnavailableException).getStatus()).toBe(503);
    await expect(c.create('tenant-A', 'Patient', { resourceType: 'Patient' })).rejects.toBeInstanceOf(FhirUnavailableException);
    // 🔴 真操作「零次請求」：fetch 只打過 /metadata，絕未打到 Patient 操作 URL (未洩漏/未污染)。
    const nonMetadataCalls = fn.mock.calls.filter(([u]) => !String(u).endsWith('/metadata'));
    expect(nonMetadataCalls.length).toBe(0);
  });

  it('上游一開始連不到→擲錯(不快取)，之後變 FHIR→重試成功 (失敗不鎖死)', async () => {
    let metadataUp = false;
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) {
        return metadataUp
          ? Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) })
          : Promise.reject(Object.assign(new Error('down'), { name: 'ECONNREFUSED' }));
      }
      return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'Patient', id: 'p1' }) });
    });
    const c = new HapiFhirClient(loadConfig({}));
    await expect(c.read('tenant-A', 'Patient', 'p1')).rejects.toBeInstanceOf(FhirUnavailableException); // 未驗證→擋
    metadataUp = true; // 上游起來了
    const r = await c.read('tenant-A', 'Patient', 'p1'); // 重試→成功 (失敗未快取鎖死)
    expect(r.id).toBe('p1');
  });

  it('上游是 FHIR → 放行並快取 (後續操作不再查 /metadata)', async () => {
    let metadataCalls = 0;
    (global as any).fetch = jest.fn((url: string) => {
      if (url.endsWith('/metadata')) { metadataCalls += 1; return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) }); }
      return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ resourceType: 'Patient', id: 'p1' }) });
    });
    const c = new HapiFhirClient(loadConfig({}));
    const r1 = await c.read('tenant-A', 'Patient', 'p1');
    const r2 = await c.read('tenant-A', 'Patient', 'p1');
    expect(r1.id).toBe('p1');
    expect(r2.id).toBe('p1');
    expect(metadataCalls).toBe(1); // 一次性驗證快取
  });
});

describe('assertFhirUpstream (啟動斷言)', () => {
  it('🔴 誤指非 FHIR (member-local) → 拋錯拒啟動', async () => {
    await expect(assertFhirUpstream('http://x:8080/fhir', memberLocalFetch as any)).rejects.toThrow(/拒絕啟動/);
  });
  it('🔴 誤指 HTML 登入頁 → 拋錯拒啟動', async () => {
    await expect(assertFhirUpstream('http://x:8080/fhir', htmlFetch as any)).rejects.toThrow();
  });
  it('是 FHIR → 不拋、回 null', async () => {
    await expect(assertFhirUpstream('http://x:8081/fhir', okFetch as any)).resolves.toBeNull();
  });
  it('連不到 → 不拋、回警告字串 (PoC HAPI 未起)', async () => {
    const warn = await assertFhirUpstream('http://x:9999/fhir', downFetch as any);
    expect(typeof warn).toBe('string');
    expect(warn).toMatch(/未連通/);
  });
});

/**
 * Codex 退修 Major 1/3 源頭回歸：searchAll 逐頁追 Bundle.link[next] 合併全量；
 * next 跨源或頁面非 Bundle → fail-closed 擲錯（不得把部分當全量、把異常當空成功）。
 */
describe('HapiFhirClient.searchAll 分頁完整性（Codex Major 1/3）', () => {
  const PAGE_BASE = 'http://fhir.test/fhir';
  const cfg = loadConfig({ FHIR_BASE_URL: PAGE_BASE, FHIR_TIMEOUT_MS: '2000' });
  const origFetch = global.fetch;
  const jsonRes = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/fhir+json' },
    text: async () => JSON.stringify(body),
  });
  const CAP = { resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' };
  const obsEntry = (id: string) => ({ resource: { resourceType: 'Observation', id }, search: { mode: 'match' } });
  afterEach(() => { (global as any).fetch = origFetch; });

  it('追 next 連結合併全量：兩頁各一筆 → 回 2 筆', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      if (url.includes('page=2')) return Promise.resolve(jsonRes(200, { resourceType: 'Bundle', type: 'searchset', entry: [obsEntry('o2')] }));
      return Promise.resolve(jsonRes(200, {
        resourceType: 'Bundle', type: 'searchset', total: 2,
        entry: [obsEntry('o1')],
        link: [{ relation: 'next', url: `${PAGE_BASE}/tenant-A/Observation?page=2` }],
      }));
    });
    const client = new HapiFhirClient(cfg);
    const bundle = await client.searchAll('tenant-A', 'Observation', { status: 'final' });
    const ids = (bundle as any).entry.map((e: any) => e.resource.id);
    expect(ids).toEqual(['o1', 'o2']);
  });

  it('接受 HAPI base 層分頁 next（/fhir?_getpages=…，pathname 即 base，不帶 partition 段）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      if (url.includes('_getpages')) return Promise.resolve(jsonRes(200, { resourceType: 'Bundle', type: 'searchset', entry: [obsEntry('o2')] }));
      return Promise.resolve(jsonRes(200, {
        resourceType: 'Bundle', type: 'searchset', total: 2,
        entry: [obsEntry('o1')],
        // HAPI 真實分頁連結：base 層＋_getpages token（無 /tenant-A/Observation 路徑段）
        link: [{ relation: 'next', url: `${PAGE_BASE}?_getpages=abc-123&_getpagesoffset=20&_count=20` }],
      }));
    });
    const client = new HapiFhirClient(cfg);
    const bundle = await client.searchAll('tenant-A', 'Observation', {});
    const ids = (bundle as any).entry.map((e: any) => e.resource.id);
    expect(ids).toEqual(['o1', 'o2']);
  });

  it('🔴 next 連結跨源 → fail-closed 擲錯（不得被導向外部）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      return Promise.resolve(jsonRes(200, {
        resourceType: 'Bundle', type: 'searchset',
        entry: [obsEntry('o1')],
        link: [{ relation: 'next', url: 'http://evil.test/fhir?page=2' }],
      }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🔴 search 回非 Bundle → fail-closed 擲錯（不得把異常當空成功）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      return Promise.resolve(jsonRes(200, { resourceType: 'Observation', id: 'not-a-bundle' }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  // ── Codex 複審退修（第 2 輪）回歸：同 host 錯路徑/他 partition、非 searchset、壞 entry、total 不符 ──
  it('🔴 next 同 host 但不在 base/partition 路徑下（/not-fhir/tenant-B）→ 擲錯（防 token 外洩他路徑）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      return Promise.resolve(jsonRes(200, {
        resourceType: 'Bundle', type: 'searchset',
        entry: [obsEntry('o1')],
        link: [{ relation: 'next', url: `${PAGE_BASE.replace('/fhir', '')}/not-fhir/tenant-B/Observation?page=2` }],
      }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🔴 Bundle.type 非 searchset（transaction-response）→ 擲錯', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      return Promise.resolve(jsonRes(200, { resourceType: 'Bundle', type: 'transaction-response', entry: [obsEntry('o1')] }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🔴 Bundle.entry 非陣列（壞回應）→ 擲錯（不得當空成功）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      return Promise.resolve(jsonRes(200, { resourceType: 'Bundle', type: 'searchset', total: 10, entry: 'broken' }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🔴 首頁聲明 total 與合併 match 筆數不符 → 擲錯（分頁不完整）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      // 聲明 total:5 卻只有一筆、且無 next → 不完整
      return Promise.resolve(jsonRes(200, { resourceType: 'Bundle', type: 'searchset', total: 5, entry: [obsEntry('o1')] }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  // ── Codex 第3輪殘留（第4次精確修補，Wilson 批 A）：total/link「存在但形狀非法」須 fail-closed ──
  it('🔴 total 存在但非數字（字串 "5"）→ 擲錯（不得當成未提供而跳過完整性）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      return Promise.resolve(jsonRes(200, { resourceType: 'Bundle', type: 'searchset', total: '5', entry: [] }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🔴 link 存在但非陣列（"broken"）→ 擲錯（不得當成無下一頁）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      return Promise.resolve(jsonRes(200, { resourceType: 'Bundle', type: 'searchset', total: 0, entry: [], link: 'broken' }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🔴 next link 存在但 url 缺失/非法 → 擲錯（不得靜默回部分）', async () => {
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/metadata')) return Promise.resolve(jsonRes(200, CAP));
      return Promise.resolve(jsonRes(200, {
        resourceType: 'Bundle', type: 'searchset', entry: [obsEntry('o1')],
        link: [{ relation: 'next' }], // 有 next 關係但無 url
      }));
    });
    const client = new HapiFhirClient(cfg);
    await expect(client.searchAll('tenant-A', 'Observation', {})).rejects.toBeInstanceOf(FhirUnavailableException);
  });
});

/**
 * 讀寫一致性 header 回歸（Codex m2）：search/searchAll 出站須帶 Cache-Control: no-cache
 * （繞過 HAPI reuse_cached_search_results_millis(60s)、讀到本租戶剛寫入），read-by-id 不帶
 * （強一致、維持可快取語意），且不覆蓋既有 Accept。移除 no-cache 即轉紅。
 */
describe('HapiFhirClient search 帶 no-cache、read 不帶（讀寫一致性 header 回歸；Codex m2）', () => {
  const cfg = loadConfig({ FHIR_BASE_URL: 'http://fhir.test/fhir', FHIR_TIMEOUT_MS: '2000' });
  const CAP = { resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' };
  const origFetch = global.fetch;
  let calls: Array<{ url: string; headers: Record<string, string> }>;
  // 擷取非 /metadata 的出站請求 header；body 一律回合法 searchset/資源，確保只測 header 不觸發其它守門。
  const capture = (bodyFor: (url: string) => unknown) => {
    calls = [];
    (global as any).fetch = jest.fn((url: string, init?: { headers?: Record<string, string> }) => {
      if (!url.endsWith('/metadata')) calls.push({ url, headers: init?.headers ?? {} });
      const body = url.endsWith('/metadata') ? CAP : bodyFor(url);
      return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/fhir+json' }, text: async () => JSON.stringify(body) });
    });
  };
  const emptySearchset = () => ({ resourceType: 'Bundle', type: 'searchset', total: 0, entry: [] });
  afterEach(() => { (global as any).fetch = origFetch; });

  it('search() 出站帶 Cache-Control: no-cache，且保留 Accept', async () => {
    capture(() => emptySearchset());
    const client = new HapiFhirClient(cfg);
    await client.search('tenant-A', 'Observation', { status: 'final' });
    const req = calls.find((c) => c.url.includes('/Observation'));
    expect(req).toBeDefined();
    expect(req!.headers['Cache-Control']).toBe('no-cache');
    expect(req!.headers['Accept']).toBe('application/fhir+json');
  });

  it('searchAll() 首頁同樣帶 no-cache（整串分頁以新鮮首頁快照進行）', async () => {
    capture(() => emptySearchset());
    const client = new HapiFhirClient(cfg);
    await client.searchAll('tenant-A', 'Observation', { status: 'final' });
    const first = calls.find((c) => c.url.includes('/Observation'));
    expect(first).toBeDefined();
    expect(first!.headers['Cache-Control']).toBe('no-cache');
  });

  it('read() by-id 出站不帶 Cache-Control（強一致、維持可快取語意）', async () => {
    capture(() => ({ resourceType: 'Observation', id: 'o1' }));
    const client = new HapiFhirClient(cfg);
    await client.read('tenant-A', 'Observation', 'o1');
    const req = calls.find((c) => c.url.includes('/Observation/o1'));
    expect(req).toBeDefined();
    expect(req!.headers['Cache-Control']).toBeUndefined();
    expect(req!.headers['Accept']).toBe('application/fhir+json');
  });
});
