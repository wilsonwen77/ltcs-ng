// 規範即時查詢：示範資料（後端未連線時 DEV fallback）。
// 🔴 鏡像後端控制中樞已鍵入之官方參考值（源 L0070059 附表二/四/五、第10條），非前端捏造；
//    逐碼單價(附表四)取代表性子集供查詢/前綴搜尋示範，費率四包鏡像後端完整結構。
//    待官方逐格核對項一律標 pending（數值 null），不臆造。本檔僅供顯示，不計價。
import type { ChargeCodeResult, OfficialRates } from '../api/chargeReference';

const CHARGE_SOURCE_NOTE =
  '官方參考值（源 L0070059 附表四 FileId=0000398331；未經 L 級異質審，待逐格視覺核對）';
const RATES_SOURCE_NOTE =
  '官方參考值（源 L0070059 附表二/附表五/第10條；未經 L 級異質審，待逐格視覺核對）';

/** 給付碼表示範子集（值同後端初鍵官方值）：涵蓋 AA/BA/BB/BC/CA/CB/CD/GA 供前綴搜尋示範。 */
export const CHARGE_CODES_MOCK: ChargeCodeResult = {
  source: CHARGE_SOURCE_NOTE,
  effectiveFrom: '2025-09-01',
  pendingReview: ['BB07', 'EA01', 'EB03', 'ED01', 'ED02', 'ED03', 'ED06', 'EE02', 'EE03', 'EE04', 'EE05', 'EF01', 'EF02', 'EF03'],
  entries: [
    { code: 'AA01', unitPrice: 1700, remoteIslandPrice: 2040 },
    { code: 'AA03', unitPrice: 600, remoteIslandPrice: 720 },
    { code: 'BA01', unitPrice: 260, remoteIslandPrice: 310 },
    { code: 'BA02', unitPrice: 195, remoteIslandPrice: 235 },
    { code: 'BA05', unitPrice: 310, remoteIslandPrice: 370 },
    { code: 'BA09', unitPrice: 2200, remoteIslandPrice: 2640 },
    { code: 'BB01', unitPrice: 675, remoteIslandPrice: 810 },
    { code: 'BB05', unitPrice: 920, remoteIslandPrice: 1105 },
    { code: 'BC01', unitPrice: 625, remoteIslandPrice: 750 },
    { code: 'BC03', unitPrice: 760, remoteIslandPrice: 915 },
    { code: 'CA08', unitPrice: 6000, remoteIslandPrice: 7200 },
    { code: 'CB04', unitPrice: 9000, remoteIslandPrice: 10800 },
    { code: 'CD02', unitPrice: 6000, remoteIslandPrice: 7200 },
    { code: 'GA03', unitPrice: 1250, remoteIslandPrice: 1500 },
    { code: 'GA04', unitPrice: 625, remoteIslandPrice: 750 },
    { code: 'GA07', unitPrice: 170, remoteIslandPrice: 205 },
    { code: 'GA09', unitPrice: 770, remoteIslandPrice: 925 },
  ],
};

/** 四包錢費率/額度示範（值同後端初鍵官方值；待官方項為 null＋pending）。 */
export const OFFICIAL_RATES_MOCK: OfficialRates = {
  source: RATES_SOURCE_NOTE,
  effectiveFrom: '2025-09-01',
  cmsMonthlyQuota: { 2: 10020, 3: 15460, 4: 18580, 5: 24100, 6: 28070, 7: 32090, 8: 36180 },
  respiteAnnualQuota: { level2to6: 32340, level7to8: 48510 },
  assistiveDeviceQuota: { group1Traditional: 40000, group2SmartTech: 60000 },
  foreignCaregiverQuotaRatio: 0.3,
  copayRatio: {
    careAndProfessional: { type1: 0.0, type2: 0.05, type3: 0.16 },
    respite: { type1: 0.0, type2: 0.05, type3: 0.16 },
    assistiveDevice: { type1: 0.0, type2: 0.1, type3: 0.3 },
  },
  pending: {
    chargeCodeUnitPrices: null,
    transportZonePrices: null,
    remoteIslandSurcharge: null,
    copayOtherPackages: null,
  },
};
