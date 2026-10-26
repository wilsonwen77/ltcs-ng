import { createHash } from "node:crypto";
import { IG, codeSystemUrl, valueSetUrl, igDate } from "./conformance";

/**
 * Converts the 29-ish KindItem code tables (`code_tables.json`) into proper FHIR
 * R4 CodeSystem + ValueSet resources.
 *
 * Per 規範文件 §4: the source only has DISPLAY strings ("不可直接轉"). We must
 * supply code / system / version / status — NOT just the display text. So each
 * concept gets a stable machine `code` distinct from its Chinese `display`.
 */

export interface Concept {
  code: string;
  display: string;
}

export interface CodeSystemResource {
  resourceType: "CodeSystem";
  id: string;
  url: string;
  version: string;
  name: string;
  title: string;
  status: "draft";
  experimental: true;
  date: string;
  publisher: string;
  caseSensitive: true;
  valueSet: string;
  content: "complete";
  count: number;
  concept: Concept[];
}

export interface ValueSetResource {
  resourceType: "ValueSet";
  id: string;
  url: string;
  version: string;
  name: string;
  title: string;
  status: "draft";
  experimental: true;
  date: string;
  publisher: string;
  compose: { include: { system: string; version: string }[] };
}

/** Entries that are documentation placeholders, not real concepts. */
function isPlaceholder(display: string): boolean {
  return display.includes("…") || display.includes("...");
}

/**
 * 由「顯示字內容」推導穩定機器碼（Codex R3：不可用陣列序號，否則插入/重排會跑號，
 * 害歷史 Observation/Claim/Payroll 參照失真）。
 * - "PO(口服)" 自帶碼 → 用 "PO"、display "口服"。
 * - 其餘用 `${table}-<content-hash8>`：同一 display 永遠得同碼，與順序無關。
 */
export function deriveConcept(table: string, display: string, _index?: number): Concept {
  const embedded = /^\s*([A-Za-z0-9/+_-]+)\s*\((.+)\)\s*$/.exec(display);
  if (embedded) {
    return { code: embedded[1]!.trim(), display: embedded[2]!.trim() };
  }
  const trimmed = display.trim();
  const hash8 = createHash("sha256").update(`${table}|${trimmed}`).digest("hex").slice(0, 8);
  return { code: `${table}-${hash8}`, display: trimmed };
}

export interface TableConversion {
  table: string;
  codeSystem: CodeSystemResource;
  valueSet: ValueSetResource;
  conceptCount: number;
  skippedPlaceholders: number;
}

export function convertTable(table: string, rawValues: string[]): TableConversion {
  const date = igDate();
  const concepts: Concept[] = [];
  let skipped = 0;
  const seen = new Set<string>();

  rawValues.forEach((display, i) => {
    if (isPlaceholder(display)) {
      skipped += 1;
      return;
    }
    const c = deriveConcept(table, display, i);
    // Guard against collisions from embedded-code parsing.
    let code = c.code;
    let n = 1;
    while (seen.has(code)) code = `${c.code}-${++n}`;
    seen.add(code);
    concepts.push({ code, display: c.display });
  });

  const csUrl = codeSystemUrl(table);
  const vsUrl = valueSetUrl(table);

  const codeSystem: CodeSystemResource = {
    resourceType: "CodeSystem",
    id: `ltcs-${table}`,
    url: csUrl,
    version: IG.version,
    name: table,
    title: `LTCS-NG ${table} CodeSystem`,
    status: "draft",
    experimental: true,
    date,
    publisher: IG.publisher,
    caseSensitive: true,
    valueSet: vsUrl,
    content: "complete",
    count: concepts.length,
    concept: concepts,
  };

  const valueSet: ValueSetResource = {
    resourceType: "ValueSet",
    id: `ltcs-${table}`,
    url: vsUrl,
    version: IG.version,
    name: table,
    title: `LTCS-NG ${table} ValueSet`,
    status: "draft",
    experimental: true,
    date,
    publisher: IG.publisher,
    compose: { include: [{ system: csUrl, version: IG.version }] },
  };

  return { table, codeSystem, valueSet, conceptCount: concepts.length, skippedPlaceholders: skipped };
}

/** Convert every code table in the source object (skips the `_source` meta key). */
export function convertAll(source: Record<string, unknown>): TableConversion[] {
  return Object.entries(source)
    .filter(([key, val]) => key !== "_source" && Array.isArray(val))
    .map(([table, val]) => convertTable(table, val as string[]));
}
