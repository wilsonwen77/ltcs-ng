export const PHARMACIST_CSV_HEADERS = ['patientId', 'documentType', 'drugCode', 'status', 'recordedAt'] as const;
export type PharmacistCsvRow = Record<(typeof PHARMACIST_CSV_HEADERS)[number], string>;
export type PharmacistCsvOptions = { registeredDrugCodes?: ReadonlySet<string>; deferDrugCodeValidation?: boolean };
export type PharmacistCsvResult = { headers: string[]; rows: PharmacistCsvRow[]; errors: string[] };

const FORBIDDEN_HEADERS = new Set(['name', 'patientName', 'identityId', 'nationalId', 'address', 'phone', '病人姓名', '身分證字號']);

function parseLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { cell += '"'; i += 1; } else quoted = !quoted;
    } else if (char === ',' && !quoted) { cells.push(cell); cell = ''; } else cell += char;
  }
  if (quoted) throw new Error('unterminated quote');
  cells.push(cell);
  return cells;
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function parsePharmacistCsv(text: string, options: PharmacistCsvOptions = {}): PharmacistCsvResult {
  const errors: string[] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line, index, all) => line !== '' || index < all.length - 1);
  if (lines.length === 0 || lines[0] === '') return { headers: [], rows: [], errors: ['missing header'] };
  let headers: string[];
  try { headers = parseLine(lines[0]); } catch { return { headers: [], rows: [], errors: ['header parse error'] }; }
  for (const header of headers) {
    if (FORBIDDEN_HEADERS.has(header)) errors.push(`forbidden header: ${header}`);
    if (!PHARMACIST_CSV_HEADERS.includes(header as (typeof PHARMACIST_CSV_HEADERS)[number])) errors.push(`unknown header: ${header}`);
  }
  if (headers.length !== new Set(headers).size) errors.push('duplicate header');
  const rows: PharmacistCsvRow[] = [];
  for (let lineNo = 1; lineNo < lines.length; lineNo += 1) {
    let cells: string[];
    try { cells = parseLine(lines[lineNo]); } catch { errors.push(`row ${lineNo + 1}: parse error`); continue; }
    if (cells.length !== headers.length) { errors.push(`row ${lineNo + 1}: column count mismatch`); continue; }
    const row = Object.fromEntries(headers.map((header, i) => [header, cells[i].trim()])) as PharmacistCsvRow;
    if (!/^pat-[A-Za-z0-9_-]+$/.test(row.patientId ?? '')) errors.push(`row ${lineNo + 1}: invalid patientId`);
    if (row.drugCode && !options.registeredDrugCodes && !options.deferDrugCodeValidation) errors.push(`row ${lineNo + 1}: drugCode registry unavailable`);
    else if (row.drugCode && options.registeredDrugCodes && !options.registeredDrugCodes.has(row.drugCode)) errors.push(`row ${lineNo + 1}: unknown drugCode`);
    if (Object.keys(row).some((key) => !PHARMACIST_CSV_HEADERS.includes(key as (typeof PHARMACIST_CSV_HEADERS)[number]))) continue;
    if (errors.some((error) => error.startsWith(`row ${lineNo + 1}:`))) continue;
    rows.push(row);
  }
  return errors.length > 0 ? { headers, rows: [], errors } : { headers, rows, errors };
}

export function exportPharmacistCsv(rows: PharmacistCsvRow[]): string {
  const body = rows.map((row) => PHARMACIST_CSV_HEADERS.map((header) => csvCell(row[header] ?? '')).join(','));
  return `${PHARMACIST_CSV_HEADERS.join(',')}\n${body.length ? `${body.join('\n')}\n` : ''}`;
}
