/**
 * 最小 RFC4180 CSV 解析器（藥品 ETL 用；官方開放資料為 UTF-8+BOM、含引號欄）。
 * 逐字掃描，正確處理：BOM 去除、引號欄、欄內逗號、欄內跳脫引號("")、欄內換行。
 * 不依賴外部套件（backend 無 csv 相依），確定性、可單元測試。
 */

/** 解析整份 CSV 文字為 rows（每列為字串陣列）。保留空字串欄，不 trim（trim 由上層依欄義處理）。 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  // 去 UTF-8 BOM。
  let i = 0;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  const n = text.length;
  let fieldStarted = false; // 區分「空列」與「單一空欄」
  for (; i < n; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } // 跳脫引號
        else inQuotes = false;
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') { inQuotes = true; fieldStarted = true; continue; }
    if (c === ',') { row.push(field); field = ''; fieldStarted = true; continue; }
    if (c === '\r') { continue; } // 併入 \r\n：忽略 \r，交給 \n 收列
    if (c === '\n') {
      // 收列：有任何欄/欄起始才算一列，杜絕結尾空行變成 [''].
      if (fieldStarted || field !== '' || row.length > 0) {
        row.push(field);
        rows.push(row);
      }
      field = '';
      row = [];
      fieldStarted = false;
      continue;
    }
    field += c;
    fieldStarted = true;
  }
  // 收尾最後一列（無結尾換行時）。
  if (fieldStarted || field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * 解析 CSV 為「物件陣列」：第一列為表頭，後續每列對應成 {header: value}。
 * 欄數不足以空字串補、超出者忽略（容錯官方資料偶發欄數不齊）。
 */
export function parseCsvObjects(text: string): Array<Record<string, string>> {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  const out: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) obj[headers[c]] = cells[c] ?? '';
    out.push(obj);
  }
  return out;
}
