import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { DrugConcept } from './etl/drug-master.types';
import {
  MedicationCandidateDto,
  MedicationDetailDto,
  toMedicationCandidateDto,
  toMedicationDetailDto,
} from './medication.contract';
import { toPhoneticKeys, isZhuyinQuery, isPinyinQuery } from './phonetic';

/**
 * 藥品主檔快選服務（P1 ③）：載入 ETL 產出的 master.ndjson 到記憶體，建索引供
 * 「輸入片語/健保碼/成分 → 前綴+模糊 → top N 候選」查詢，<150ms、純本地不外呼。
 *
 * fail-closed：master 不存在(未跑 ETL)→ isReady()=false、search 回 []（不假資料、不外呼）。
 * 測試可直接 indexConcepts(fixture) 注入小資料、不載 54MB 檔。
 */
@Injectable()
export class MedicationMasterService implements OnModuleInit {
  private readonly logger = new Logger(MedicationMasterService.name);
  private byCode = new Map<string, IndexRow[]>();
  private rows: IndexRow[] = [];
  private ready = false;

  onModuleInit(): void {
    const path = process.env.DRUG_MASTER_PATH || join(__dirname, '..', '..', 'data', 'drug-master', 'master.ndjson');
    if (!existsSync(path)) {
      this.logger.warn(`[medication] master.ndjson 不存在(${path})：快選未就緒(fail-closed 回空)，請先跑 ETL build-master`);
      return;
    }
    try {
      const text = readFileSync(path, 'utf8');
      const concepts: DrugConcept[] = [];
      for (const line of text.split('\n')) {
        const s = line.trim();
        if (s === '') continue;
        concepts.push(JSON.parse(s) as DrugConcept);
      }
      this.indexConcepts(concepts);
      if (!this.isReady()) {
        throw new Error('master.ndjson 不含任何可用的健保碼、藥名與有效日期列');
      }
      this.logger.log(`[medication] 快選索引就緒：${concepts.length} 筆藥品`);
    } catch (e) {
      this.logger.error(`[medication] 載入 master 失敗：${String((e as Error).message)}（fail-closed 回空）`);
      throw new Error(`[medication] master.ndjson 損毀或不可讀，拒絕啟動：${String((e as Error).message)}`);
    }
  }

  /** 建索引（公開供測試注入 fixture）。預先算好小寫比對欄，查詢時零配置掃描。 */
  indexConcepts(concepts: DrugConcept[]): void {
    const byCode = new Map<string, IndexRow[]>();
    const rows: IndexRow[] = [];
    for (const c of concepts) {
      const effectiveFrom = parseRocDate(c.validFrom);
      const effectiveTo = parseRocDate(c.validTo);
      if (!c.nhiCode.trim() || !c.nameZh.trim() || effectiveFrom === undefined || effectiveTo === undefined) continue;
      const phon = toPhoneticKeys(c.nameZh || '');
      const row: IndexRow = {
        c,
        effectiveFrom,
        effectiveTo,
        codeL: c.nhiCode.toLowerCase(),
        nameEnL: (c.nameEn || '').toLowerCase(),
        nameZh: c.nameZh || '',
        ingredientL: (c.ingredient || '').toLowerCase(),
        atcL: (c.atc || '').toLowerCase(),
        pinyin: phon.pinyin,
        pinyinInitials: phon.pinyinInitials,
        zhuyin: phon.zhuyin,
        zhuyinInitials: phon.zhuyinInitials,
      };
      const versions = byCode.get(c.nhiCode) ?? [];
      versions.push(row);
      byCode.set(c.nhiCode, versions);
      rows.push(row);
    }
    for (const versions of byCode.values()) versions.sort((a, b) => b.effectiveFrom - a.effectiveFrom);
    rows.sort((a, b) => b.effectiveFrom - a.effectiveFrom);
    this.byCode = byCode;
    this.rows = rows;
    this.ready = rows.length > 0;
  }

  isReady(): boolean {
    return this.ready;
  }

  size(): number {
    return this.rows.length;
  }

  getByCode(code: string, asOf = new Date()): MedicationDetailDto | undefined {
    const day = taipeiDay(asOf);
    const row = this.byCode.get(code)?.find((candidate) => isEffectiveRow(candidate, day));
    return row ? toMedicationDetailDto(row.c) : undefined;
  }

  /**
   * 快選：q＝片語/健保碼/成分；回 top limit（預設 10、上限 10）候選，依匹配分數降序。
   * 評分：健保碼完全>碼前綴>名/ATC/成分前綴>名/ATC/成分子字串。無命中(score 0)不回。純本地。
   */
  search(q: string, limit = 10, asOf = new Date()): MedicationCandidateDto[] {
    const raw = (q ?? '').trim();
    if (raw === '' || !this.ready) return [];
    const ql = raw.toLowerCase();
    const cap = Math.max(1, Math.min(limit || 10, 10));
    const day = taipeiDay(asOf);
    // 查詢型別（整次查詢算一次）：注音 / 純拼音；供 score() 注音/拼音 fallback 比對。
    const zhuQuery = isZhuyinQuery(raw) ? raw : '';
    const pyQuery = !zhuQuery && isPinyinQuery(ql) ? ql : '';
    const hits: Array<{ dto: MedicationCandidateDto; score: number }> = [];
    const seenCodes = new Set<string>();
    for (const r of this.rows) {
      if (!isEffectiveRow(r, day)) continue;
      if (seenCodes.has(r.c.nhiCode)) continue;
      seenCodes.add(r.c.nhiCode);
      const s = this.score(r, raw, ql, zhuQuery, pyQuery);
      if (s > 0) {
        const hit = {
          dto: toMedicationCandidateDto(r.c),
          score: s,
        };
        if (hits.length < cap) {
          hits.push(hit);
        } else {
          let worst = 0;
          for (let i = 1; i < hits.length; i += 1) {
            if (compareHits(hits[i], hits[worst]) > 0) worst = i;
          }
          if (compareHits(hit, hits[worst]) < 0) hits[worst] = hit;
        }
      }
    }
    // 分數降序、同分以健保碼穩定排序（確定性）。
    hits.sort(compareHits);
    return hits.slice(0, cap).map(({ dto }) => dto);
  }

  private score(r: IndexRow, raw: string, ql: string, zhuQuery: string, pyQuery: string): number {
    if (r.codeL === ql) return 1000;
    if (r.codeL.startsWith(ql)) return 500;
    let best = 0;
    if (r.nameEnL.startsWith(ql)) best = Math.max(best, 400);
    if (r.nameZh.startsWith(raw)) best = Math.max(best, 400);
    if (r.atcL.startsWith(ql)) best = Math.max(best, 360);
    if (r.ingredientL.startsWith(ql)) best = Math.max(best, 320);
    if (best === 0) {
      if (r.nameEnL.includes(ql) || r.nameZh.includes(raw)) best = 200;
      else if (r.atcL.includes(ql) || r.ingredientL.includes(ql)) best = 150;
    }
    // 功能①：注音/拼音 fallback（既有碼/名/ATC/成分皆未命中時才比，避免干擾既有排序）。
    if (best === 0) {
      if (zhuQuery && r.zhuyin) {
        if (r.zhuyin.startsWith(zhuQuery)) best = 380;
        else if (r.zhuyinInitials.startsWith(zhuQuery)) best = 360;
        else if (r.zhuyin.includes(zhuQuery)) best = 180;
      } else if (pyQuery) {
        if (r.pinyin.startsWith(pyQuery)) best = 390; // 全拼音前綴
        else if (r.pinyinInitials.startsWith(pyQuery)) best = 370; // 首字母前綴（即打即搜）
        else if (r.pinyin.includes(pyQuery)) best = 190;
      }
    }
    return best;
  }
}

/** 民國日期（YYMMDD／YYYMMDD）轉成可比較的 UTC 日；格式或日期不合法時拒絕。 */
export function parseRocDate(value: string): number | undefined {
  const raw = (value ?? '').trim();
  if (!/^\d{6,7}$/.test(raw)) return undefined;
  const yearDigits = raw.length - 4;
  const year = Number(raw.slice(0, yearDigits)) + 1911;
  const month = Number(raw.slice(yearDigits, yearDigits + 2));
  const day = Number(raw.slice(yearDigits + 2));
  const utc = Date.UTC(year, month - 1, day);
  const date = new Date(utc);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return utc;
}

export function isEffective(concept: DrugConcept, asOf: Date): boolean {
  const from = parseRocDate(concept.validFrom);
  const to = parseRocDate(concept.validTo);
  const day = taipeiDay(asOf);
  return from !== undefined && to !== undefined && from <= day && day <= to;
}

function isEffectiveRow(row: IndexRow, day: number): boolean {
  return row.effectiveFrom <= day && day <= row.effectiveTo;
}

function taipeiDay(value: Date): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(get('year'), get('month') - 1, get('day'));
}

function compareHits(
  a: { dto: MedicationCandidateDto; score: number },
  b: { dto: MedicationCandidateDto; score: number },
): number {
  return (b.score - a.score) || (a.dto.nhiCode < b.dto.nhiCode ? -1 : a.dto.nhiCode > b.dto.nhiCode ? 1 : 0);
}

interface IndexRow {
  c: DrugConcept;
  effectiveFrom: number;
  effectiveTo: number;
  codeL: string;
  nameEnL: string;
  nameZh: string;
  ingredientL: string;
  atcL: string;
  pinyin: string;
  pinyinInitials: string;
  zhuyin: string;
  zhuyinInitials: string;
}
