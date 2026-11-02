#!/usr/bin/env node
/**
 * Workstation E2E gate for the loopback OCR agent.
 * Uses synthetic bytes only; never accepts a patient document in this runner.
 */
const base = process.env.VITE_OCR_LOCAL_AGENT_URL || 'http://127.0.0.1:4317';
const token = process.env.OCR_LOCAL_AGENT_TOKEN || '';
const tenant = process.env.OCR_E2E_TENANT || 'e2e-tenant';
const jobId = `e2e-${Date.now()}`;

if (!token || token.length < 24) {
  console.error(JSON.stringify({ status: 'blocked', reason: 'OCR_LOCAL_AGENT_TOKEN missing or too short', secretsRevealed: false }));
  process.exit(1);
}

const url = `${base.replace(/\/$/, '')}/v1/intake`;
let response;
try {
  response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'image/jpeg',
      'x-ltcs-local-agent-token': token,
      'x-ltcs-tenant-id': tenant,
      'x-ltcs-job-id': jobId,
      'x-ltcs-document-type': 'medication-bag',
    },
    body: Buffer.from('synthetic-e2e-only'),
  });
} catch (error) {
  console.error(JSON.stringify({ status: 'blocked', reason: 'local agent unavailable', error: error instanceof Error ? error.name : 'unknown', secretsRevealed: false }));
  process.exit(1);
}

let payload = null;
try { payload = await response.json(); } catch { /* handled below */ }
const safe = payload && typeof payload === 'object' ? payload : {};
const ok = response.status === 202
  && safe.status === 'queued'
  && safe.externalProvider === 'blocked'
  && safe.fhirWrite === 'blocked-until-pharmacist-confirmation'
  && safe.source?.kind === 'local-file'
  && typeof safe.source?.handle === 'string'
  && /^[a-f0-9]{64}$/.test(safe.source.handle);

console.log(JSON.stringify({
  status: ok ? 'pass' : 'blocked',
  httpStatus: response.status,
  jobId,
  opaqueHandle: ok,
  externalProvider: safe.externalProvider ?? null,
  fhirWrite: safe.fhirWrite ?? null,
  secretsRevealed: false,
}));
process.exitCode = ok ? 0 : 1;
