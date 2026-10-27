import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const CANONICAL = 'https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode';
export const RESOURCE_ID = 'ltcs-NHIDrugCode';
export const TENANT_SECURITY_SYSTEM = 'https://ltcs-ng.tw/fhir/tenant';
const DEFAULT_FAKE_CODE = 'LTCS-NOT-A-REAL-NHI-CODE';

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

export function validateArtifact(resource, manifest, { verifyArtifactHash = true } = {}) {
  invariant(resource && resource.resourceType === 'CodeSystem', 'artifact must be a FHIR CodeSystem');
  invariant(resource.id === RESOURCE_ID, `artifact id must be ${RESOURCE_ID}`);
  invariant(resource.url === CANONICAL, `artifact canonical must be ${CANONICAL}`);
  invariant(resource.content === 'complete', 'artifact content=complete is required; empty/not-present shells are forbidden');
  invariant(Array.isArray(resource.concept) && resource.concept.length > 0, 'artifact must contain concepts');
  invariant(Number.isInteger(resource.count) && resource.count === resource.concept.length, 'CodeSystem.count must match concept length');
  invariant(manifest && typeof manifest === 'object', 'manifest is required');
  invariant(resource.version === manifest.terminologyVersion, 'CodeSystem version must match manifest terminologyVersion');
  invariant(resource.count === manifest.nhiConcepts, 'CodeSystem count must match manifest count');
  invariant(/^[a-f0-9]{64}$/i.test(manifest.terminologySha256 ?? ''), 'manifest terminologySha256 must be a SHA-256 hex digest');
  const suffix = String(resource.version).match(/\+nhi\.([a-f0-9]{12})$/i)?.[1];
  invariant(suffix && suffix.toLowerCase() === manifest.terminologySha256.slice(0, 12).toLowerCase(), 'CodeSystem version hash suffix must match manifest hash suffix');

  const codes = new Set();
  for (const concept of resource.concept) {
    invariant(typeof concept?.code === 'string' && concept.code.trim() !== '', 'artifact contains a blank code');
    invariant(!codes.has(concept.code), `artifact contains duplicate code: ${concept.code}`);
    codes.add(concept.code);
  }
  if (verifyArtifactHash) {
    invariant(/^[a-f0-9]{64}$/i.test(manifest.codeSystemSha256 ?? ''), 'manifest codeSystemSha256 must be a SHA-256 hex digest');
    const actual = createHash('sha256').update(`${JSON.stringify(resource)}\n`, 'utf8').digest('hex');
    invariant(actual === manifest.codeSystemSha256.toLowerCase(), 'CodeSystem SHA-256 does not match manifest');
  }
  return { version: resource.version, count: resource.count };
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function semanticHash(resource) {
  const hash = createHash('sha256');
  for (const key of Object.keys(resource).filter((key) => key !== 'meta').sort()) {
    hash.update(JSON.stringify(key));
    if (key === 'concept' && Array.isArray(resource.concept)) {
      for (const concept of resource.concept) hash.update(stableStringify(concept));
    } else {
      hash.update(stableStringify(resource[key]));
    }
  }
  return hash.digest('hex');
}

export function parseCredential(env) {
  const clientId = env.TERMINOLOGY_CLIENT_ID ?? '';
  const clientSecret = env.TERMINOLOGY_CLIENT_SECRET ?? '';
  invariant(clientId !== '' && clientSecret !== '', 'dedicated terminology client credentials are required');
  return { clientId, clientSecret };
}

async function parseJsonResponse(response, operation) {
  const text = await response.text();
  invariant(response.ok, `${operation} failed with HTTP ${response.status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${operation} returned non-JSON content`);
  }
}

async function getToken({ tokenUrl, audience, credential, fetchFn }) {
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: credential.clientId,
    client_secret: credential.clientSecret,
  });
  if (audience) body.set('audience', audience);
  const response = await fetchFn(tokenUrl, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const payload = await parseJsonResponse(response, 'terminology admin token request');
  invariant(typeof payload.access_token === 'string' && payload.access_token !== '', 'terminology admin token response missing access_token');
  return payload.access_token;
}

function verifyReadback(resource, expected) {
  // HAPI 會加入 meta/versionId/lastUpdated；原始 bytes hash 只驗輸入檔，
  // 讀回則驗完整內容契約，並確認全域碼表沒有租戶標記。
  validateArtifact(resource, expected.manifest, { verifyArtifactHash: false });
  invariant(resource.version === expected.artifact.version, 'readback version mismatch');
  invariant(semanticHash(resource) === semanticHash(expected.artifact), 'readback terminology content mismatch');
  const tenantTags = (resource.meta?.security ?? []).filter((coding) => coding?.system === TENANT_SECURITY_SYSTEM);
  invariant(tenantTags.length === 0, 'global CodeSystem must not carry a tenant security tag');
}

function parameterBoolean(parameters, name) {
  return parameters?.parameter?.find((item) => item?.name === name)?.valueBoolean;
}

async function validateCode({ base, token, code, expected, fetchFn }) {
  const url = new URL(`${base}/CodeSystem/$validate-code`);
  url.searchParams.set('url', CANONICAL);
  url.searchParams.set('code', code);
  url.searchParams.set('version', expected.version);
  const response = await fetchFn(url, { headers: { Accept: 'application/fhir+json', Authorization: `Bearer ${token}` } });
  const payload = await parseJsonResponse(response, `$validate-code ${code}`);
  const result = parameterBoolean(payload, 'result');
  invariant(typeof result === 'boolean', `$validate-code ${code} did not return a boolean result`);
  return result;
}

/**
 * 擷取資源版本為 ETag（Codex 整合退修 Major #4 樂觀鎖）。
 * 優先 HTTP ETag header，其次 body.meta.versionId；都沒有→null（退回無條件，相容最小 mock）。
 */
function etagOf(response, body) {
  try {
    const h = response?.headers?.get?.('etag') ?? response?.headers?.get?.('ETag');
    if (h) return h;
  } catch { /* 無 headers（測試 mock）→ 退回 versionId */ }
  const v = body?.meta?.versionId;
  return v ? `W/"${v}"` : null;
}

export async function loadTerminology({
  artifact,
  manifest,
  credential,
  fhirBaseUrl,
  tokenUrl,
  audience = '',
  knownCode,
  fakeCode = DEFAULT_FAKE_CODE,
  fetchFn = fetch,
}) {
  const expected = validateArtifact(artifact, manifest);
  invariant(credential?.clientId && credential?.clientSecret, 'dedicated terminology credential is required');
  invariant(typeof fhirBaseUrl === 'string' && fhirBaseUrl !== '', 'FHIR_BASE_URL is required');
  invariant(typeof tokenUrl === 'string' && tokenUrl !== '', 'KEYCLOAK_TOKEN_URL is required');
  invariant(typeof knownCode === 'string' && knownCode !== '', 'known code is required');
  invariant(!artifact.concept.some(({ code }) => code === fakeCode), 'configured fake code unexpectedly exists in artifact');

  const token = await getToken({ tokenUrl, audience, credential, fetchFn });
  const base = `${fhirBaseUrl.replace(/\/$/, '')}/DEFAULT`;
  const resourceUrl = `${base}/CodeSystem/${RESOURCE_ID}`;
  const snapshotResponse = await fetchFn(resourceUrl, { headers: { Accept: 'application/fhir+json', Authorization: `Bearer ${token}` } });
  const snapshot = snapshotResponse.status === 404 || snapshotResponse.status === 410
    ? null
    : await parseJsonResponse(snapshotResponse, 'global CodeSystem snapshot');
  // 樂觀鎖基準（Codex #4）：snapshot 的版本；更新時以 If-Match 綁定，避免覆蓋他人並發寫入。
  const snapshotETag = snapshot === null ? null : etagOf(snapshotResponse, snapshot);
  // Codex delta-2 #4：更新既有資源但拿不到其版本 → 無法安全條件寫入，fail-closed 拒絕盲目覆寫。
  invariant(snapshot === null || !!snapshotETag,
    'existing global CodeSystem snapshot lacks a version/ETag; refusing blind overwrite (fail-closed)');

  let rollbackNeeded = false;
  let ourETag = null; // 我方成功寫入後的版本；回滾只還原「仍是我方版本」者。
  try {
    let putResponse;
    try {
      const putHeaders = { Accept: 'application/fhir+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/fhir+json' };
      // 條件式寫入：建立→If-None-Match:*（他人已建則 412）；更新→If-Match:snapshot（期間被改則 412）。
      if (snapshot === null) putHeaders['If-None-Match'] = '*';
      else if (snapshotETag) putHeaders['If-Match'] = snapshotETag;
      putResponse = await fetchFn(resourceUrl, { method: 'PUT', headers: putHeaders, body: JSON.stringify(artifact) });
    } catch (error) {
      rollbackNeeded = true; // 網路錯誤時不知道伺服器是否已落地，必須嘗試恢復。
      throw error;
    }
    // Codex delta #4：我方版本【只】在 2xx 成功 PUT 後、取自主 PUT 回應本身採信（非 readback、非失敗回應）。
    ourETag = putResponse.ok ? etagOf(putResponse, null) : null;
    // 412＝並發衝突：我方寫入未落地（前置條件失敗），不需回滾、不得覆蓋他人版本。
    invariant(putResponse.status !== 412,
      'global CodeSystem precondition failed (concurrent terminology update detected); aborted without overwrite');
    rollbackNeeded = putResponse.ok || putResponse.status >= 500;
    invariant(putResponse.ok, `global CodeSystem PUT failed with HTTP ${putResponse.status}`);
    const readResponse = await fetchFn(resourceUrl, { headers: { Accept: 'application/fhir+json', Authorization: `Bearer ${token}` } });
    const readback = await parseJsonResponse(readResponse, 'global CodeSystem readback');
    verifyReadback(readback, { artifact, manifest });
    invariant(await validateCode({ base, token, code: knownCode, expected, fetchFn }), 'known code was rejected');
    invariant(!(await validateCode({ base, token, code: fakeCode, expected, fetchFn })), 'fake code was accepted');
  } catch (cause) {
    if (!rollbackNeeded) throw cause;
    const reason = cause instanceof Error ? cause.message : 'unknown load error';
    // Codex delta #4：回滾只能綁「主 PUT 回應所證明的我方版本」。拿不到該版本時【安全跳過】，
    // 絕不無條件回滾——否則可能把 readback 前由他人寫入的新版本當成我方版本而覆蓋。
    if (!ourETag) {
      throw new Error(`${reason}; global rollback skipped: cannot prove our write version (not overwritten)`);
    }
    const rollbackErrors = [];
    let rollbackSkippedConcurrent = false;
    try {
      // 回滾綁 If-Match 我方版本：若期間另一 loader 已產生更新版本（412），不可覆蓋 → 跳過、誠實回報。
      const headers = { Accept: 'application/fhir+json', Authorization: `Bearer ${token}`, 'If-Match': ourETag };
      const response = snapshot === null
        ? await fetchFn(resourceUrl, { method: 'DELETE', headers })
        : await fetchFn(resourceUrl, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/fhir+json' }, body: JSON.stringify(snapshot) });
      if (response.status === 412) {
        rollbackSkippedConcurrent = true; // 他人已有更新版本，不覆蓋。
      } else if (!(response.ok || (snapshot === null && (response.status === 404 || response.status === 410)))) {
        rollbackErrors.push(`HTTP ${response.status}`);
      }
    } catch (error) {
      rollbackErrors.push(error instanceof Error ? error.name : 'network error');
    }
    if (rollbackSkippedConcurrent) {
      throw new Error(`${reason}; global rollback skipped: a newer concurrent version exists (not overwritten)`);
    }
    invariant(rollbackErrors.length === 0, `${reason}; global rollback failed (${rollbackErrors.join(', ')})`);
    throw new Error(`${reason}; global CodeSystem change rolled back`);
  }
  return { version: expected.version, count: expected.count };
}

async function main() {
  const artifactPath = process.env.TERMINOLOGY_ARTIFACT_PATH ?? '/data/CodeSystem-NHIDrugCode.populated.json';
  const manifestPath = process.env.TERMINOLOGY_MANIFEST_PATH ?? '/data/manifest.json';
  const [artifact, manifest] = await Promise.all([
    readFile(artifactPath, 'utf8').then(JSON.parse),
    readFile(manifestPath, 'utf8').then(JSON.parse),
  ]);
  const summary = await loadTerminology({
    artifact,
    manifest,
    credential: parseCredential(process.env),
    fhirBaseUrl: process.env.FHIR_BASE_URL ?? '',
    tokenUrl: process.env.KEYCLOAK_TOKEN_URL ?? '',
    audience: process.env.FHIR_TOKEN_AUDIENCE ?? '',
    knownCode: process.env.TERMINOLOGY_KNOWN_CODE ?? artifact.concept?.[0]?.code,
    fakeCode: process.env.TERMINOLOGY_FAKE_CODE ?? DEFAULT_FAKE_CODE,
  });
  process.stdout.write(`${JSON.stringify({ status: 'verified', canonical: CANONICAL, terminology: summary })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`terminology loader failed: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    process.exitCode = 1;
  });
}
