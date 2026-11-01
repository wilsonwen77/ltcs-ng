import { BadRequestException } from '@nestjs/common';
import { parseCsv } from '../medication/etl/csv';

export const PHARMACIST_CSV_HEADERS = ['patientId', 'documentType', 'drugCode', 'status', 'recordedAt'] as const;
export type PharmacistCsvRow = Record<(typeof PHARMACIST_CSV_HEADERS)[number], string>;

const FORBIDDEN_HEADERS = new Set(['name', 'patientName', 'identityId', 'nationalId', 'address', 'phone', '病人姓名', '身分證字號']);

export function previewPharmacistCsv(text: unknown, lookupDrugCode?: (code: string) => boolean): { headers: string[]; rows: PharmacistCsvRow[]; errors: string[] } {
  if (typeof text !== 'string' || text.length === 0 || text.length > 2_000_000) {
    throw new BadRequestException('csv must be a non-empty UTF-8 string under 2MB');
  }
  const parsed = parseCsv(text);
  if (parsed.length === 0) return { headers: [], rows: [], errors: ['missing header'] };
  const headers = parsed[0].map((header) => header.trim());
  const errors: string[] = [];
  for (const header of headers) {
    if (FORBIDDEN_HEADERS.has(header)) errors.push(`forbidden header: ${header}`);
    if (!PHARMACIST_CSV_HEADERS.includes(header as (typeof PHARMACIST_CSV_HEADERS)[number])) errors.push(`unknown header: ${header}`);
  }
  if (headers.length !== new Set(headers).size) errors.push('duplicate header');
  const rows: PharmacistCsvRow[] = [];
  for (let i = 1; i < parsed.length; i += 1) {
    const cells = parsed[i];
    if (cells.length !== headers.length) { errors.push(`row ${i + 1}: column count mismatch`); continue; }
    const row = Object.fromEntries(headers.map((header, c) => [header, cells[c].trim()])) as PharmacistCsvRow;
    if (!/^pat-[A-Za-z0-9_-]+$/.test(row.patientId ?? '')) errors.push(`row ${i + 1}: invalid patientId`);
    if (row.drugCode && !lookupDrugCode) errors.push(`row ${i + 1}: drugCode registry unavailable`);
    else if (row.drugCode && lookupDrugCode && !lookupDrugCode(row.drugCode)) errors.push(`row ${i + 1}: unknown drugCode`);
    if (!errors.some((error) => error.startsWith(`row ${i + 1}:`))) rows.push(row);
  }
  return errors.length > 0 ? { headers, rows: [], errors } : { headers, rows, errors };
}
