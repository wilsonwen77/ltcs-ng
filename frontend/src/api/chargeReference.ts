// 規範即時查詢 API（唯讀）：接後端 GET /charge-codes、GET /official-rates。
// 🔴 純查詢顯示：只取官方「參考值」＋來源註，前端不計價、不扣額度、不申報（無任何寫入路由）。
// 🔴 fail-closed：PROD(NO_FALLBACK) 後端失敗一律拋錯、不退 mock；DEV 後端未起時退示範參考值（lastSource=mock）。
import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import { CHARGE_CODES_MOCK, OFFICIAL_RATES_MOCK } from '../data/chargeReferenceMock';

/** 單一給付碼：一般地區價 unitPrice、原住民族地區及離島價 remoteIslandPrice（元）。 */
export interface ChargeCodeRow {
  code: string;
  unitPrice: number;
  remoteIslandPrice: number;
}

export interface ChargeCodeResult {
  source: string;
  effectiveFrom: string;
  /** 待官方逐格核對（排版誤抽已排除、暫無單價）之碼。 */
  pendingReview: string[];
  entries: ChargeCodeRow[];
}

/** 身分三類部分負擔比率（第一類低收0 / 第二類中低收 / 第三類一般戶）。 */
export interface CopayTriple {
  type1: number | null;
  type2: number | null;
  type3: number | null;
}

export interface OfficialRates {
  source: string;
  effectiveFrom: string;
  /** CMS 失能等級每月額度（第1包）。鍵為等級字串/數字。 */
  cmsMonthlyQuota: Record<string, number>;
  respiteAnnualQuota: { level2to6: number | null; level7to8: number | null };
  assistiveDeviceQuota: { group1Traditional: number | null; group2SmartTech: number | null };
  /** 外籍看護家庭第1包額度比率（第10條）。 */
  foreignCaregiverQuotaRatio: number | null;
  copayRatio: {
    careAndProfessional: CopayTriple;
    respite: CopayTriple;
    assistiveDevice: CopayTriple;
  };
  /** 尚待官方逐格核對、未納入之項目（值恆 null）。 */
  pending: Record<string, unknown>;
}

/** 來源旗標：頁層據此顯示「示範資料（後端未連線）」標記。 */
export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

/** 防禦式解析：只保留 code/unitPrice/remoteIslandPrice 型別正確者，依碼排序。 */
function toChargeRows(entries: unknown): ChargeCodeRow[] {
  if (!Array.isArray(entries)) return [];
  const rows: ChargeCodeRow[] = [];
  for (const e of entries) {
    const o = e as { code?: unknown; unitPrice?: unknown; remoteIslandPrice?: unknown };
    if (typeof o?.code === 'string' && typeof o.unitPrice === 'number' && typeof o.remoteIslandPrice === 'number') {
      rows.push({ code: o.code, unitPrice: o.unitPrice, remoteIslandPrice: o.remoteIslandPrice });
    }
  }
  rows.sort((a, b) => a.code.localeCompare(b.code));
  return rows;
}

function mockCharge(): ChargeCodeResult {
  lastSource = 'mock';
  return { ...CHARGE_CODES_MOCK, entries: toChargeRows(CHARGE_CODES_MOCK.entries) };
}

function mockRates(): OfficialRates {
  lastSource = 'mock';
  return OFFICIAL_RATES_MOCK;
}

/** 查全部給付碼單價（唯讀）；搜尋/前綴過濾於頁層本地進行（碼少、即時反應、免逐鍵往返）。 */
export async function listChargeCodes(): Promise<ChargeCodeResult> {
  if (FORCE_MOCK) return mockCharge();
  try {
    const res = await fetch(`${API_BASE}/charge-codes`, {
      method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`charge-codes ${res.status}`);
    let body: Partial<ChargeCodeResult>;
    try {
      body = (await res.json()) as Partial<ChargeCodeResult>;
    } catch {
      throw new Error('charge-codes 回應無效');
    }
    lastSource = 'live';
    return {
      source: typeof body.source === 'string' ? body.source : '',
      effectiveFrom: typeof body.effectiveFrom === 'string' ? body.effectiveFrom : '',
      pendingReview: Array.isArray(body.pendingReview)
        ? body.pendingReview.filter((x): x is string => typeof x === 'string')
        : [],
      entries: toChargeRows(body.entries),
    };
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed：不靜默退 mock
    console.warn('[chargeReference] 後端不可用，fallback 到示範碼表：', (err as Error).message);
    return mockCharge();
  }
}

/** 查官方費率/額度表（唯讀）：CMS 月額／喘息年度／輔具額度／部分負擔三類／外籍 30%。 */
export async function getOfficialRates(): Promise<OfficialRates> {
  if (FORCE_MOCK) return mockRates();
  try {
    const res = await fetch(`${API_BASE}/official-rates`, {
      method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`official-rates ${res.status}`);
    let body: OfficialRates;
    try {
      body = (await res.json()) as OfficialRates;
    } catch {
      throw new Error('official-rates 回應無效');
    }
    lastSource = 'live';
    return body;
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed：不靜默退 mock
    console.warn('[chargeReference] 後端不可用，fallback 到示範費率：', (err as Error).message);
    return mockRates();
  }
}
