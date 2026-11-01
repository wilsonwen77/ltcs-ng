import { describe, expect, it } from 'vitest';
import { exportPharmacistCsv, parsePharmacistCsv } from '../api/pharmacistCsv';

describe('pharmacist CSV safety contract', () => {
  it('parses allowed rows and exports only the safe allowlist', () => {
    const parsed = parsePharmacistCsv('patientId,documentType,drugCode,status,recordedAt\npat-1,藥袋,NHI-001,pending,2026-11-01T10:00:00Z', { registeredDrugCodes: new Set(['NHI-001']) });
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toEqual([{ patientId: 'pat-1', documentType: '藥袋', drugCode: 'NHI-001', status: 'pending', recordedAt: '2026-11-01T10:00:00Z' }]);
    expect(exportPharmacistCsv(parsed.rows)).toBe('patientId,documentType,drugCode,status,recordedAt\npat-1,藥袋,NHI-001,pending,2026-11-01T10:00:00Z\n');
  });

  it('rejects PII headers and unknown or fake drug codes', () => {
    const parsed = parsePharmacistCsv('patientId,name,drugCode\npat-1,王小明,FAKE-001', { registeredDrugCodes: new Set(['NHI-001']) });
    expect(parsed.rows).toEqual([]);
    expect(parsed.errors).toEqual(expect.arrayContaining([
      'forbidden header: name',
      'row 2: unknown drugCode',
    ]));
  });

  it('rejects malformed rows without producing a partial import', () => {
    const parsed = parsePharmacistCsv('patientId,documentType,drugCode\npat-1,處方箋,NHI-001,extra', { registeredDrugCodes: new Set(['NHI-001']) });
    expect(parsed.rows).toEqual([]);
    expect(parsed.errors).toContain('row 2: column count mismatch');
  });

  it('可延後藥碼查驗到人工確認，但不跳過伺服器查驗', () => {
    const parsed = parsePharmacistCsv('patientId,documentType,drugCode\npat-1,藥袋,NHI-001', { deferDrugCodeValidation: true });
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0].drugCode).toBe('NHI-001');
  });
});
