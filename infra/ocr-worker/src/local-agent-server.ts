import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LocalSourceHandleProducer, SOURCE_MIME_TYPES, MAX_SOURCE_BYTES } from './producer/source-handle';
import { registerAndEnqueueLocalFile } from './local-intake';
import type { Queue } from 'bullmq';
import type { OcrJob } from './ocr-client';

const DOC_TYPES = new Set(['藥袋', '處方箋', '其他紙本']);
const JOB_RE = /^[A-Za-z0-9._-]{1,128}$/;

export interface LocalAgentServerOptions {
  port: number;
  token: string;
  sourceRoot: string;
  registryDir: string;
  queue: Queue<OcrJob>;
  allowOrigin?: string;
}

function json(res: ServerResponse, status: number, body: unknown, origin?: string): void {
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.writeHead(status);
  res.end(JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += part.length;
    if (total > MAX_SOURCE_BYTES) throw new Error('LTCS-OCR-022 檔案大小超過 7MB');
    chunks.push(part);
  }
  if (total <= 0) throw new Error('LTCS-OCR-022 檔案不可為空');
  return Buffer.concat(chunks);
}

/** 僅供同機瀏覽器使用的 local agent HTTP contract；不對外綁定、不把原圖送入 BFF/Redis。 */
export function createLocalAgentServer(options: LocalAgentServerOptions): Server {
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error('LTCS-OCR-040 port 無效');
  if (!options.token || options.token.length < 24) throw new Error('LTCS-OCR-041 local agent token 太短');
  const producer = new LocalSourceHandleProducer(options.registryDir, undefined, { sourceRoot: options.sourceRoot });
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const allowedOrigin = options.allowOrigin && origin === options.allowOrigin ? origin : undefined;
    if (req.method === 'OPTIONS') {
      if (origin && !allowedOrigin) return json(res, 403, { error: 'origin blocked' });
      if (allowedOrigin) res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-LTCS-Document-Type, X-LTCS-Job-Id, X-LTCS-Tenant, X-LTCS-Local-Agent-Token');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.writeHead(204); res.end(); return;
    }
    if (req.method !== 'POST' || req.url !== '/v1/intake') return json(res, 404, { error: 'not found' }, allowedOrigin);
    if (origin && !allowedOrigin) return json(res, 403, { error: 'origin blocked' });
    if (req.headers['x-ltcs-local-agent-token'] !== options.token) return json(res, 401, { error: 'agent authentication required' }, allowedOrigin);
    const mimeType = String(req.headers['content-type'] ?? '').split(';', 1)[0];
    const documentTypeWire = String(req.headers['x-ltcs-document-type'] ?? 'other');
    const documentType = documentTypeWire === 'medication-bag' ? '藥袋' : documentTypeWire === 'prescription' ? '處方箋' : documentTypeWire === 'other' ? '其他紙本' : documentTypeWire;
    const jobId = String(req.headers['x-ltcs-job-id'] ?? `paper-${Date.now()}`);
    const tenant = String(req.headers['x-ltcs-tenant'] ?? 'local');
    if (!(SOURCE_MIME_TYPES as readonly string[]).includes(mimeType)) return json(res, 415, { error: 'mime blocked' }, allowedOrigin);
    if (!DOC_TYPES.has(documentType) || !JOB_RE.test(jobId) || !tenant || tenant.includes(':')) return json(res, 400, { error: 'metadata invalid' }, allowedOrigin);
    try {
      const bytes = await body(req);
      await mkdir(options.sourceRoot, { recursive: true, mode: 0o700 });
      const filePath = join(options.sourceRoot, `incoming-${randomBytes(16).toString('hex')}`);
      await writeFile(filePath, bytes, { mode: 0o600, flag: 'wx' });
      const queued = await registerAndEnqueueLocalFile({ jobId, tenant, realPath: filePath, mimeType }, producer, options.queue);
      return json(res, 202, { jobId: queued.jobId, status: 'queued', source: queued.source, externalProvider: 'blocked', fhirWrite: 'blocked-until-pharmacist-confirmation' }, allowedOrigin);
    } catch (error) {
      return json(res, 400, { error: error instanceof Error ? error.message : 'intake failed' }, allowedOrigin);
    }
  });
  return server;
}
