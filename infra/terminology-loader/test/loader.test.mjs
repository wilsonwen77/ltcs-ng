import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { CANONICAL, loadTerminology, loadValueSets, parseCredential, validateArtifact, validateValueSet } from '../src/loader.mjs';

const HASH = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
function artifact(overrides = {}) {
  return { resourceType: 'CodeSystem', id: 'ltcs-NHIDrugCode', url: CANONICAL,
    version: '0.1.0+nhi.abcdef123456', content: 'complete', count: 2,
    concept: [{ code: 'A001', display: 'Drug A' }, { code: 'B002', display: 'Drug B' }], ...overrides };
}
function manifest(overrides = {}) {
  return { terminologyVersion: '0.1.0+nhi.abcdef123456', terminologySha256: HASH, nhiConcepts: 2,
    codeSystemSha256: createHash('sha256').update(`${JSON.stringify(artifact())}\n`).digest('hex'), ...overrides };
}
const credential = { clientId: 'ltcsng-terminology-loader', clientSecret: 'secret' };
// 真 HAPI 的寫入/讀取回應都帶 ETag（資源版本）；mock 比照附預設 ETag，使回滾走版本綁定路徑（Codex #4）。
function response(status, body, etag = 'W/"1"') {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body),
    headers: { get: (k) => (String(k).toLowerCase() === 'etag' ? etag : null) } };
}
// 無 ETag 回應（模擬伺服器未提供版本）：用於驗證「拿不到我方版本→安全跳過、不覆蓋」。
function responseNoEtag(status, body) { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) }; }

test('accepts only the complete canonical artifact bound to full SHA-256', () => {
  assert.deepEqual(validateArtifact(artifact(), manifest()), { version: artifact().version, count: 2 });
  assert.throws(() => validateArtifact(artifact({ content: 'not-present', count: 0, concept: [] }), manifest()), /content=complete/);
  assert.throws(() => validateArtifact(artifact({ url: 'https://wrong.example/CodeSystem/NHI' }), manifest()), /canonical/);
  const tampered = artifact(); tampered.concept[0].display = 'TAMPERED';
  assert.throws(() => validateArtifact(tampered, manifest()), /CodeSystem SHA-256/);
});

test('rejects count, blank code, duplicate code, and manifest drift', () => {
  assert.throws(() => validateArtifact(artifact({ count: 1 }), manifest()), /CodeSystem.count/);
  assert.throws(() => validateArtifact(artifact({ concept: [{ code: ' ' }, { code: 'B002' }] }), manifest()), /blank code/);
  assert.throws(() => validateArtifact(artifact({ concept: [{ code: 'A001' }, { code: 'A001' }] }), manifest()), /duplicate code/);
  assert.throws(() => validateArtifact(artifact(), manifest({ nhiConcepts: 3 })), /manifest count/);
});

test('requires one dedicated terminology-admin credential', () => {
  assert.deepEqual(parseCredential({ TERMINOLOGY_CLIENT_ID: 'admin', TERMINOLOGY_CLIENT_SECRET: 'x' }), { clientId: 'admin', clientSecret: 'x' });
  assert.throws(() => parseCredential({ TERMINOLOGY_CLIENT_ID: 'admin' }), /dedicated terminology client/);
});

test('writes one global CodeSystem with no tenant URL or tag and validates true/false codes', async () => {
  const calls = []; let stored = null;
  const fetchFn = async (url, options = {}) => {
    const value = String(url); calls.push({ value, options });
    if (value.includes('/token')) return response(200, { access_token: 'token' });
    if (value.includes('$validate-code')) { const code = new URL(value).searchParams.get('code'); return response(200, { resourceType: 'Parameters', parameter: [{ name: 'result', valueBoolean: code === 'A001' }] }); }
    if (options.method === 'PUT') { stored = JSON.parse(options.body); return response(200, stored); }
    return stored ? response(200, stored) : response(404, {});
  };
  const summary = await loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn });
  assert.deepEqual(summary, { version: artifact().version, count: 2 });
  assert.ok(calls.some(({ value, options }) => options.method === 'PUT' && value === 'http://hapi/fhir/DEFAULT/CodeSystem/ltcs-NHIDrugCode'));
  assert.ok(calls.some(({ value }) => value.startsWith('http://hapi/fhir/DEFAULT/CodeSystem/$validate-code?')));
  assert.equal(JSON.stringify(stored).includes('https://ltcs-ng.tw/fhir/tenant'), false);
});

test('rejects forged full-content readback and restores previous global resource', async () => {
  const previous = artifact({ title: 'previous' }); let stored = previous; let putCount = 0;
  const fetchFn = async (url, options = {}) => {
    if (String(url).includes('/token')) return response(200, { access_token: 'token' });
    if (options.method === 'PUT') { putCount += 1; stored = JSON.parse(options.body); if (putCount === 1) stored.concept[1].code = 'FORGED'; return response(200, stored); }
    return response(200, stored);
  };
  await assert.rejects(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }), /content mismatch.*rolled back/);
  assert.equal(stored.title, 'previous');
});

test('does not overwrite a newer concurrent version during rollback (optimistic lock, Codex #4)', async () => {
  // snapshot=v1；我方 PUT 成功；readback 偽造→驗證失敗→需回滾；回滾時伺服器回 412
  // （另一 loader 已寫入更新版本）→ loader 必須不覆蓋、回報 skipped、不謊報 rollback 成功。
  const withEtag = (status, body, etag) => ({ ok: status >= 200 && status < 300, status,
    text: async () => JSON.stringify(body), headers: { get: (k) => (k.toLowerCase() === 'etag' ? etag : null) } });
  const prev = artifact({ title: 'v1' });
  let putCount = 0;
  const fetchFn = async (url, options = {}) => {
    const value = String(url);
    if (value.includes('/token')) return response(200, { access_token: 'token' });
    if (value.includes('$validate-code')) return withEtag(200, { resourceType: 'Parameters', parameter: [{ name: 'result', valueBoolean: true }] }, null);
    if (options.method === 'PUT') {
      putCount += 1;
      if (putCount === 1) { // 我方主寫入成功（回 v2 的 ETag）
        return withEtag(200, JSON.parse(options.body), 'W/"2"');
      }
      return withEtag(412, {}, null); // 回滾 PUT → 412 併發衝突
    }
    if (putCount === 0) return withEtag(200, prev, 'W/"1"');     // snapshot v1
    const forged = artifact(); forged.concept[1].code = 'FORGED';
    return withEtag(200, forged, 'W/"2"');                       // readback（偽造→驗證失敗）
  };
  await assert.rejects(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }),
    /rollback skipped: a newer concurrent version exists/);
  assert.equal(putCount, 2); // 一次主寫、一次被 412 擋下的回滾嘗試；沒有第三次覆蓋
});

test('safe-skips rollback when the server proves no write version (Codex #4 delta)', async () => {
  // 主 PUT 回應【無 ETag】（伺服器未提供版本）＋validation 失敗 → 不得無條件回滾，須安全跳過、不覆蓋。
  let destructiveOps = 0;
  const fetchFn = async (url, options = {}) => {
    const value = String(url);
    if (value.includes('/token')) return responseNoEtag(200, { access_token: 'token' });
    if (value.includes('$validate-code')) return responseNoEtag(200, { resourceType: 'Parameters', parameter: [{ name: 'result', valueBoolean: true }] });
    if (options.method === 'PUT') return responseNoEtag(200, JSON.parse(options.body)); // 主寫入成功、但無版本證明
    if (options.method === 'DELETE') { destructiveOps += 1; return responseNoEtag(204, {}); }
    return responseNoEtag(404, {}); // snapshot 不存在 → create 路徑
  };
  await assert.rejects(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }),
    /rollback skipped: cannot prove our write version/);
  assert.equal(destructiveOps, 0); // 無版本證明時不做破壞性回滾
});

// ── ValueSet 載入（Codex #3；dormant）──
const valueSet = (overrides = {}) => ({
  resourceType: 'ValueSet', id: 'ltcs-NHIDrugCode', url: 'https://fhir.ltcs-ng.tw/ValueSet/NHIDrugCode',
  status: 'draft', compose: { include: [{ system: CANONICAL }] }, ...overrides,
});

test('validateValueSet：接受合法 ValueSet；拒非 ValueSet／壞 url／空 compose', () => {
  assert.deepEqual(validateValueSet(valueSet()), { id: 'ltcs-NHIDrugCode', url: 'https://fhir.ltcs-ng.tw/ValueSet/NHIDrugCode' });
  assert.throws(() => validateValueSet({ resourceType: 'CodeSystem', id: 'x', url: 'https://fhir.ltcs-ng.tw/ValueSet/x' }), /must be a FHIR ValueSet/);
  assert.throws(() => validateValueSet(valueSet({ url: 'https://evil.example/ValueSet/x' })), /canonical must be under/);
  assert.throws(() => validateValueSet(valueSet({ compose: { include: [] } })), /non-empty compose.include/);
});

test('loadValueSets：建立（If-None-Match:*）＋讀回核對，回傳 metas', async () => {
  const puts = [];
  let stored = null;
  const fetchFn = async (url, options = {}) => {
    if (String(url).includes('/token')) return response(200, { access_token: 'token' });
    if (options.method === 'PUT') { puts.push({ url: String(url), headers: options.headers }); stored = JSON.parse(options.body); return response(200, stored); }
    return stored ? response(200, stored) : response(404, {}); // snapshot(404)→create；PUT 後讀回→stored
  };
  const loaded = await loadValueSets({
    valueSets: [valueSet()], credential, fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', fetchFn,
  });
  assert.deepEqual(loaded, [{ id: 'ltcs-NHIDrugCode', url: 'https://fhir.ltcs-ng.tw/ValueSet/NHIDrugCode' }]);
  assert.equal(puts.length, 1);
  assert.ok(puts[0].url.endsWith('/DEFAULT/ValueSet/ltcs-NHIDrugCode'));
  assert.equal(puts[0].headers['If-None-Match'], '*');
});

test('loadValueSets：既有但無版本→拒絕盲寫；412→中止；讀回不符→丟', async () => {
  // 既有無版本 → 拒
  await assert.rejects(() => loadValueSets({
    valueSets: [valueSet()], credential, fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token',
    fetchFn: async (url, o = {}) => String(url).includes('/token') ? response(200, { access_token: 't' }) : responseNoEtag(200, valueSet({ status: 'active' })),
  }), /refusing blind overwrite/);

  // 412 併發 → 中止
  await assert.rejects(() => loadValueSets({
    valueSets: [valueSet()], credential, fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token',
    fetchFn: async (url, o = {}) => {
      if (String(url).includes('/token')) return response(200, { access_token: 't' });
      if (o.method === 'PUT') return response(412, {});
      return response(404, {});
    },
  }), /precondition failed/);

  // 讀回不符 → 丟
  await assert.rejects(() => loadValueSets({
    valueSets: [valueSet()], credential, fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token',
    fetchFn: async (url, o = {}) => {
      if (String(url).includes('/token')) return response(200, { access_token: 't' });
      if (o.method === 'PUT') return response(200, JSON.parse(o.body));
      if (String(url).includes('/ValueSet/')) return response(200, valueSet({ id: 'tampered' }));
      return response(404, {});
    },
  }), /readback mismatch/);
});

test('deletes newly-created global resource when validation fails', async () => {
  let stored = null; const operations = [];
  const fetchFn = async (url, options = {}) => {
    const value = String(url);
    if (value.includes('/token')) return response(200, { access_token: 'token' });
    if (value.includes('$validate-code')) return response(200, { resourceType: 'Parameters', parameter: [{ name: 'result', valueBoolean: true }] });
    if (options.method === 'PUT') { operations.push('PUT'); stored = JSON.parse(options.body); return response(200, stored); }
    if (options.method === 'DELETE') { operations.push('DELETE'); stored = null; return response(204, {}); }
    return stored ? response(200, stored) : response(404, {});
  };
  await assert.rejects(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }), /fake code was accepted.*rolled back/);
  assert.deepEqual(operations, ['PUT', 'DELETE']); assert.equal(stored, null);
});

test('reports global rollback failure without claiming success', async () => {
  // 主 PUT 2xx（有版本）→ validation 失敗 → 回滾 DELETE 擲錯 → 須回報 rollback failed、不謊報成功。
  const fetchFn = async (url, options = {}) => {
    const value = String(url);
    if (value.includes('/token')) return response(200, { access_token: 'token' });
    if (value.includes('$validate-code')) return response(200, { resourceType: 'Parameters', parameter: [{ name: 'result', valueBoolean: true }] });
    if (options.method === 'PUT') return response(200, JSON.parse(options.body)); // 2xx＋ETag
    if (options.method === 'DELETE') throw new TypeError('timeout');
    return response(404, {}); // snapshot 不存在 → create
  };
  await assert.rejects(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }), /global rollback failed \(TypeError\)/);
});

test('refuses to overwrite an existing global resource whose version is unknown (Codex delta-2 #4)', async () => {
  // 既有 snapshot 存在但伺服器未提供版本（無 ETag/versionId）→ 無法安全條件寫入 → 拒絕主 PUT、根本不寫。
  let puts = 0;
  const fetchFn = async (url, options = {}) => {
    if (String(url).includes('/token')) return response(200, { access_token: 'token' });
    if (options.method === 'PUT') { puts += 1; return response(200, JSON.parse(options.body)); }
    return responseNoEtag(200, artifact({ title: 'existing' })); // snapshot 存在、無版本
  };
  await assert.rejects(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }), /refusing blind overwrite/);
  assert.equal(puts, 0);
});

test('does not issue a destructive rollback after a definitive 403 denial', async () => {
  let deleteCalls = 0;
  const fetchFn = async (url, options = {}) => {
    if (String(url).includes('/token')) return response(200, { access_token: 'token' });
    if (options.method === 'PUT') return response(403, {});
    if (options.method === 'DELETE') deleteCalls += 1;
    return response(404, {});
  };
  await assert.rejects(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }), /HTTP 403/);
  assert.equal(deleteCalls, 0);
});

test('treats an HAPI 410 tombstone as absent and recreates the fixed-id CodeSystem', async () => {
  let stored = null; let firstRead = true;
  const fetchFn = async (url, options = {}) => {
    const value = String(url);
    if (value.includes('/token')) return response(200, { access_token: 'token' });
    if (value.includes('$validate-code')) {
      const code = new URL(value).searchParams.get('code');
      return response(200, { resourceType: 'Parameters', parameter: [{ name: 'result', valueBoolean: code === 'A001' }] });
    }
    if (options.method === 'PUT') { stored = JSON.parse(options.body); return response(200, stored); }
    if (firstRead) { firstRead = false; return response(410, { resourceType: 'OperationOutcome' }); }
    return response(200, stored);
  };
  await assert.doesNotReject(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }));
  assert.equal(stored.id, 'ltcs-NHIDrugCode');
});

test('accepts rollback DELETE 410 as already absent instead of reporting rollback failure', async () => {
  let stored = null;
  const fetchFn = async (url, options = {}) => {
    const value = String(url);
    if (value.includes('/token')) return response(200, { access_token: 'token' });
    if (value.includes('$validate-code')) return response(200, {
      resourceType: 'Parameters', parameter: [{ name: 'result', valueBoolean: true }],
    });
    if (options.method === 'PUT') { stored = JSON.parse(options.body); return response(200, stored); }
    if (options.method === 'DELETE') { stored = null; return response(410, { resourceType: 'OperationOutcome' }); }
    return stored ? response(200, stored) : response(404, {});
  };
  await assert.rejects(() => loadTerminology({ artifact: artifact(), manifest: manifest(), credential,
    fhirBaseUrl: 'http://hapi/fhir', tokenUrl: 'http://keycloak/token', knownCode: 'A001', fetchFn }),
  /fake code was accepted; global CodeSystem change rolled back/);
});
