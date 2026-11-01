import { Injectable, OnModuleInit } from '@nestjs/common';
import { appendFile, mkdir, readFile } from 'fs/promises';
import { dirname, resolve } from 'path';
import type { PharmacistOcrStatusReceipt } from './pharmacist-ocr-status.contract';

export interface PharmacistOcrStoredStatus extends PharmacistOcrStatusReceipt { tenant: string; updatedAt: string; }

/** Durable、最小化的 OCR 狀態索引；只寫 opaque handle，不寫原文、欄位、病人或路徑。 */
@Injectable()
export class PharmacistOcrRegistryService implements OnModuleInit {
  private readonly file = resolve(process.env.PHARMACIST_OCR_REGISTRY_PATH ?? 'data/pharmacist-ocr-status.ndjson');
  private readonly rows = new Map<string, PharmacistOcrStoredStatus>();

  async onModuleInit(): Promise<void> {
    try {
      const raw = await readFile(this.file, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try { const row = JSON.parse(line) as PharmacistOcrStoredStatus; if (row.tenant && row.jobId) this.rows.set(this.key(row.tenant, row.jobId), row); } catch { /* ignore one damaged line; future writes remain available */ }
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }

  async upsert(tenant: string, receipt: PharmacistOcrStatusReceipt): Promise<PharmacistOcrStoredStatus> {
    const row: PharmacistOcrStoredStatus = { ...receipt, tenant, updatedAt: new Date().toISOString() };
    this.rows.set(this.key(tenant, receipt.jobId), row);
    await mkdir(dirname(this.file), { recursive: true });
    await appendFile(this.file, `${JSON.stringify(row)}\n`, 'utf8');
    return row;
  }

  get(tenant: string, jobId: string): PharmacistOcrStoredStatus | undefined { return this.rows.get(this.key(tenant, jobId)); }
  private key(tenant: string, jobId: string): string { return `${tenant}\u0000${jobId}`; }
}
