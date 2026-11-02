#!/usr/bin/env node
/**
 * Formal-deployment preflight for the loopback OCR agent.
 * Never prints token/key values. This is a gate, not a deployment command.
 */
import { URL } from 'node:url';

const env = process.env;
const errors = [];
const port = Number(env.OCR_LOCAL_AGENT_PORT ?? '');
if (!Number.isInteger(port) || port < 1024 || port > 65535) errors.push('OCR_LOCAL_AGENT_PORT must be 1024..65535');

const token = env.OCR_LOCAL_AGENT_TOKEN ?? '';
if (token.length < 24) errors.push('OCR_LOCAL_AGENT_TOKEN must be at least 24 characters');

const origin = env.OCR_LOCAL_AGENT_ALLOW_ORIGIN ?? '';
if (!origin) errors.push('OCR_LOCAL_AGENT_ALLOW_ORIGIN is required');
else {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname)) errors.push('OCR_LOCAL_AGENT_ALLOW_ORIGIN must be a loopback http origin');
  } catch { errors.push('OCR_LOCAL_AGENT_ALLOW_ORIGIN must be a valid URL'); }
}

const artifactKey = env.OCR_ARTIFACT_KEY ?? '';
try {
  if (Buffer.from(artifactKey, 'base64').length !== 32) errors.push('OCR_ARTIFACT_KEY must decode to 32 bytes');
} catch { errors.push('OCR_ARTIFACT_KEY must be base64'); }

for (const name of ['OCR_SOURCE_ROOT', 'OCR_SOURCE_REGISTRY_DIR', 'OCR_ARTIFACT_DIR']) {
  if (!env[name]?.trim()) errors.push(`${name} is required`);
}

const result = { status: errors.length ? 'blocked' : 'ready-for-deployment', errors, secretsRevealed: false };
console.log(JSON.stringify(result));
process.exitCode = errors.length ? 1 : 0;
