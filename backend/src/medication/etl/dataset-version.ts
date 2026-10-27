import { createHash } from 'crypto';
import { DrugConcept } from './drug-master.types';

export interface TerminologyVersion {
  version: string;
  sha256: string;
}

/** 綁定實際落盤的 CodeSystem JSON bytes，供載入前偵測竄改或錯檔。 */
export function hashCodeSystemArtifact(serialized: string): string {
  return createHash('sha256').update(serialized, 'utf8').digest('hex');
}

/** FHIR primitive 不得用空字串；沒有中文品名時直接省略 display。 */
export function fhirDisplay(value: string): { display?: string } {
  const display = value.trim();
  return display === '' ? {} : { display };
}

/**
 * 以術語內容產生資料版號，與 IG 軟體版號分離。
 * 排序後雜湊確保來源列順序改變不會換版，實際內容變動才換版。
 */
export function buildTerminologyVersion(concepts: DrugConcept[], igVersion: string): TerminologyVersion {
  const stable = [...concepts].sort((a, b) => (
    a.nhiCode.localeCompare(b.nhiCode)
    || a.validFrom.localeCompare(b.validFrom)
    || a.validTo.localeCompare(b.validTo)
  ));
  const sha256 = createHash('sha256').update(JSON.stringify(stable), 'utf8').digest('hex');
  return { version: `${igVersion}+nhi.${sha256.slice(0, 12)}`, sha256 };
}
