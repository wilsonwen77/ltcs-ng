/**
 * 藥品主檔 ETL（P1 step②）：官方開放資料 → 本地藥品主檔。官方值只灌不捏造、版本化、可週更。
 *
 * 輸入（data/drug-master/raw/，gitignored）：
 *  - nhi-23715.csv   健保用藥品項（~22萬列，含歷史支付價）
 *  - tfda-9122.csv   全部藥品許可證（~8萬列）
 *  - tfda-9117.csv   仿單/外盒連結（選配；以許可證字號為鍵）
 *  - tfda-9120.csv   藥品外觀（選配；以許可證字號為鍵）
 * 輸出（data/drug-master/，gitignored）：
 *  - master.ndjson                     每行一 DrugConcept（供快選 API ③ 建索引）
 *  - CodeSystem-NHIDrugCode.populated.json  FHIR 形（對齊 G canonical/property，供 HAPI terminology）
 *  - manifest.json                     版本/筆數/dedupe/join 命中率/殘留
 *
 * Usage: npx ts-node src/medication/etl/build-master.ts
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { parseCsvObjects } from './csv';
import { dedupeNhiCurrent, buildTfdaNameIndex, isTfdaActive, normalizeName } from './transforms';
import { DrugConcept, DrugMasterManifest, TfdaEnrichment } from './drug-master.types';
import { FHIR_IG_VERSION, NHI_DRUG_CODE_SYSTEM } from '../medication.contract';
import { buildTerminologyVersion, fhirDisplay, hashCodeSystemArtifact } from './dataset-version';

const DATA_DIR = join(__dirname, '..', '..', '..', 'data', 'drug-master');
const RAW = join(DATA_DIR, 'raw');
const NHI_URL = 'https://info.nhi.gov.tw/api/iode0000s01/Dataset?rId=A21030000I-E41001-001';
const TFDA_URL = 'https://data.fda.gov.tw/data/opendata/export/36/csv';

/** 空字串過濾後產生 FHIR CodeSystem property 陣列（只放有值者）。 */
function props(c: DrugConcept): Array<{ code: string; valueString: string }> {
  const p: Array<{ code: string; valueString: string }> = [];
  const add = (code: string, v: string) => { if (v && v.trim() !== '') p.push({ code, valueString: v.trim() }); };
  add('english-name', c.nameEn);
  add('ingredient', c.ingredient);
  add('dose-form', c.doseForm);
  add('strength', [c.strengthValue, c.strengthUnit].filter((x) => x).join(' '));
  add('manufacturer', c.manufacturer);
  add('vendor', c.vendor);
  add('atc', c.atc);
  add('nhi-price', c.nhiPrice);
  add('nhi-pay-rule-pdf-url', c.payRulePdfUrl);
  if (c.tfda) {
    add('tfda-license', c.tfda.license);
    add('indication', c.tfda.indication);
    add('dosage', c.tfda.dosage);
    add('control-level', c.tfda.controlLevel);
    add('barcode', c.tfda.barcode);
    add('leaflet-pdf-url', c.tfda.leafletPdfUrl);
    add('outerbox-pdf-url', c.tfda.outerboxPdfUrl);
    add('appearance-image-url', c.tfda.appearanceImageUrl);
    add('appearance-color', c.tfda.appearanceColor);
    add('appearance-shape', c.tfda.appearanceShape);
    add('appearance-scoring', c.tfda.appearanceScoring);
  }
  return p;
}

const PROPERTY_DEFS = [
  ['english-name', '英文品名(23715)'], ['ingredient', '成分(23715)'], ['dose-form', '劑型(23715)'],
  ['strength', '規格量+單位(23715)'], ['manufacturer', '製造廠(23715)'], ['vendor', '藥商(23715)'],
  ['atc', 'ATC 代碼(23715 自帶官方值)'], ['nhi-price', '現行健保支付價(23715 dedupe 現行列)'],
  ['nhi-pay-rule-pdf-url', '給付規定 PDF 連結(23715)'],
  ['tfda-license', 'TFDA 許可證字號(9122，best-effort join)'], ['indication', '適應症(9122)'],
  ['dosage', '用法用量(9122)'], ['control-level', '管制藥品分類級別(9122)'], ['barcode', '包裝與國際條碼(9122)'],
  ['leaflet-pdf-url', '仿單 PDF 連結(9117，只存連結)'], ['outerbox-pdf-url', '外盒 PDF 連結(9117，只存連結)'],
  ['appearance-image-url', '外觀圖連結(9120，只存連結)'], ['appearance-color', '外觀顏色(9120)'],
  ['appearance-shape', '外觀形狀(9120)'], ['appearance-scoring', '刻痕(9120)'],
].map(([code, description]) => ({ code, type: 'string', description }));

function main(): void {
  const residuals: string[] = [];
  const nhiPath = join(RAW, 'nhi-23715.csv');
  const tfdaPath = join(RAW, 'tfda-9122.csv');
  if (!existsSync(nhiPath)) throw new Error(`[etl] 缺 ${nhiPath}；請先下載 23715`);
  if (!existsSync(tfdaPath)) throw new Error(`[etl] 缺 ${tfdaPath}；請先下載 9122`);

  // ── NHI 23715：parse → dedupe 到現行 concept ──
  const nhiRows = parseCsvObjects(readFileSync(nhiPath, 'utf8'));
  const codeSystemSelections = dedupeNhiCurrent(nhiRows);
  const codeSystemKeys = new Set(codeSystemSelections.map((c) => `${c.nhiCode}|${c.validFrom}|${c.validTo}`));
  const concepts = dedupeNhiCurrent(nhiRows, new Date(), { includeFuture: true });

  // ── TFDA 9122：parse → 全欄 map(許可證字號) + 名稱索引(active only) ──
  const tfdaRows = parseCsvObjects(readFileSync(tfdaPath, 'utf8'));
  const tfdaByLicense = new Map<string, Record<string, string>>();
  let tfdaActive = 0;
  let tfdaRevoked = 0;
  for (const r of tfdaRows) {
    const lic = (r['許可證字號'] ?? '').trim();
    if (lic !== '') tfdaByLicense.set(lic, r);
    if (isTfdaActive(r['註銷狀態'] ?? '')) tfdaActive++; else tfdaRevoked++;
  }
  const nameIdx = buildTfdaNameIndex(tfdaRows, { activeOnly: true });

  // ── 選配：9117 仿單/外盒、9120 外觀（以許可證字號為鍵） ──
  const linkIdx = loadTfdaLinks(residuals);

  // ── best-effort join：NHI concept → TFDA（正規化英名優先、次中名；僅「唯一」命中才綁，避免硬湊） ──
  let hitEn = 0, hitZh = 0, appearanceAttached = 0, leafletAttached = 0;
  for (const c of concepts) {
    let lic = uniqueHit(nameIdx.byEn, normalizeName(c.nameEn));
    let basis = 'name-en';
    if (!lic) { lic = uniqueHit(nameIdx.byZh, normalizeName(c.nameZh)); basis = 'name-zh'; }
    if (!lic) continue;
    const row = tfdaByLicense.get(lic);
    if (!row) continue;
    if (basis === 'name-en') hitEn++; else hitZh++;
    const links = linkIdx.get(lic);
    const enr: TfdaEnrichment = {
      license: lic,
      joinBasis: basis,
      indication: (row['適應症'] ?? '').trim(),
      dosage: (row['用法用量'] ?? '').trim(),
      controlLevel: (row['管制藥品分類級別'] ?? '').trim(),
      barcode: (row['包裝與國際條碼'] ?? '').trim(),
      revokeStatus: (row['註銷狀態'] ?? '').trim(),
      leafletPdfUrl: links?.leaflet ?? '',
      outerboxPdfUrl: links?.outerbox ?? '',
      appearanceImageUrl: links?.appearanceImage ?? '',
      appearanceColor: links?.color ?? '',
      appearanceShape: links?.shape ?? '',
      appearanceScoring: links?.scoring ?? '',
    };
    c.tfda = enr;
    if (enr.appearanceImageUrl) appearanceAttached++;
    if (enr.leafletPdfUrl) leafletAttached++;
  }

  // ── 輸出 ──
  const ndjson = concepts.map((c) => JSON.stringify(c)).join('\n') + '\n';
  writeFileSync(join(DATA_DIR, 'master.ndjson'), ndjson, 'utf8');

  const builtAt = new Date().toISOString();
  const etlVersion = FHIR_IG_VERSION;
  const terminologyConcepts = concepts.filter((c) => codeSystemKeys.has(`${c.nhiCode}|${c.validFrom}|${c.validTo}`));
  const terminology = buildTerminologyVersion(terminologyConcepts, FHIR_IG_VERSION);
  const codeSystem = {
    resourceType: 'CodeSystem',
    id: 'ltcs-NHIDrugCode',
    url: NHI_DRUG_CODE_SYSTEM,
    version: terminology.version,
    name: 'NHIDrugCode',
    title: 'LTCS-NG 健保藥碼 CodeSystem (ETL 灌入，官方值不捏造)',
    status: 'active',
    experimental: true,
    date: builtAt,
    publisher: 'LTCS-NG',
    caseSensitive: true,
    content: 'complete',
    count: terminologyConcepts.length,
    property: PROPERTY_DEFS,
    concept: terminologyConcepts.map((c) => ({ code: c.nhiCode, ...fhirDisplay(c.nameZh), property: props(c) })),
  };
  const codeSystemJson = JSON.stringify(codeSystem) + '\n';
  writeFileSync(join(DATA_DIR, 'CodeSystem-NHIDrugCode.populated.json'), codeSystemJson, 'utf8');

  if (hitEn + hitZh === 0) residuals.push('NHI↔TFDA 名稱 join 命中 0：英/中名格式差異大或需官方對照表（licId≠許可證字號，非官方鍵）。');
  if (!linkIdx.size) residuals.push('9117/9120 連結未載入（raw 無 tfda-9117.csv/tfda-9120.csv）：外觀/仿單 property 留空，待補下載。');
  residuals.push('NHI↔TFDA 一對一仍待官方對照表證實；name-join 僅唯一命中才綁、未命中不捏造。');

  const manifest: DrugMasterManifest = {
    etlVersion,
    terminologyVersion: terminology.version,
    terminologySha256: terminology.sha256,
    codeSystemSha256: hashCodeSystemArtifact(codeSystemJson),
    builtAt,
    sources: [
      { dataset: '23715 健保用藥品項', url: NHI_URL, rawRows: nhiRows.length },
      { dataset: '9122 全部藥品許可證', url: TFDA_URL, rawRows: tfdaRows.length, note: 'csv 下載實為 ZIP、內層 36_2.csv' },
    ],
    nhiRawRows: nhiRows.length,
    nhiConcepts: terminologyConcepts.length,
    masterRows: concepts.length,
    nhiDedupedFrom: nhiRows.length,
    tfdaRows: tfdaRows.length,
    tfdaActive,
    tfdaRevoked,
    joinHitByNameZh: hitZh,
    joinHitByNameEn: hitEn,
    joinHitTotal: hitEn + hitZh,
    joinHitRatePct: concepts.length ? Math.round(((hitEn + hitZh) / concepts.length) * 1000) / 10 : 0,
    appearanceAttached,
    leafletAttached,
    residuals,
  };
  writeFileSync(join(DATA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // eslint-disable-next-line no-console
  console.log('[etl] ' + JSON.stringify(manifest, null, 2));
}

/** 唯一命中：索引值只有一個許可證字號才回傳（多個=ambiguous→不綁，避免硬湊）。 */
function uniqueHit(idx: Map<string, string[]>, key: string): string | undefined {
  if (key === '') return undefined;
  const arr = idx.get(key);
  return arr && arr.length === 1 ? arr[0] : undefined;
}

interface TfdaLink { leaflet: string; outerbox: string; appearanceImage: string; color: string; shape: string; scoring: string }

/** 載入 9117/9120（選配）。表頭確認後填欄名；缺檔回空 Map（記殘留）。 */
function loadTfdaLinks(residuals: string[]): Map<string, TfdaLink> {
  const idx = new Map<string, TfdaLink>();
  const p9117 = join(RAW, 'tfda-9117.csv');
  const p9120 = join(RAW, 'tfda-9120.csv');
  const ensure = (lic: string): TfdaLink => {
    const cur = idx.get(lic) ?? { leaflet: '', outerbox: '', appearanceImage: '', color: '', shape: '', scoring: '' };
    idx.set(lic, cur);
    return cur;
  };
  if (existsSync(p9117)) {
    for (const r of parseCsvObjects(readFileSync(p9117, 'utf8'))) {
      const lic = (r['許可證字號'] ?? '').trim();
      if (lic === '') continue;
      const l = ensure(lic);
      // 9117 表頭(實測)：許可證字號,中文品名,英文品名,仿單圖檔連結,外盒圖檔連結。
      l.leaflet = (r['仿單圖檔連結'] ?? '').trim();
      l.outerbox = (r['外盒圖檔連結'] ?? '').trim();
    }
  }
  if (existsSync(p9120)) {
    for (const r of parseCsvObjects(readFileSync(p9120, 'utf8'))) {
      const lic = (r['許可證字號'] ?? '').trim();
      if (lic === '') continue;
      const l = ensure(lic);
      // 9120 表頭(實測)：...,形狀,特殊劑型,顏色,特殊氣味,刻痕,外觀尺寸,標註一,標註二,外觀圖檔連結。
      l.appearanceImage = (r['外觀圖檔連結'] ?? '').trim();
      l.color = (r['顏色'] ?? '').trim();
      l.shape = (r['形狀'] ?? '').trim();
      l.scoring = (r['刻痕'] ?? '').trim();
    }
  }
  void residuals;
  return idx;
}

main();
