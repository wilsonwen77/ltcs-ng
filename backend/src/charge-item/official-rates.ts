/**
 * 四包錢官方費率設定檔（供 pricing-engine 注入）。
 *
 * 🔴 來源與信心（控制中樞 2026-11-03 親自鍵入、非捏造）：
 *   官方正本＝全國法規資料庫「長期照顧服務申請及給付辦法」L0070059
 *     - 附表二（長照需要等級及給付項目之額度）PDF FileId=0000398330
 *       https://law.moj.gov.tw/LawClass/LawGetFile.ashx?FileId=0000398330&lan=C
 *     - 附表五（部分負擔比率）PDF FileId=0000398333
 *       https://law.moj.gov.tw/LawClass/LawGetFile.ashx?FileId=0000398333&lan=C
 *     - 第10條（外籍看護家庭 30%）＝全國法規 L0070059 條文
 *   取得方式：控制中樞本機 pdftotext 解壓官方 PDF（WebFetch 讀不到 FlateDecode）＋研究交叉核對。
 *   生效：PDF 日期 2025-06-24，對應辦法 114/9/1 施行版本。
 *   信心：以下 HIGH 值為單欄不含糊、與研究/縣市附表三方吻合者；AMBIGUOUS/未取者一律 null＋標 pending，禁臆造。
 *
 * ⚠️ 仍為「待最終官方 PDF 逐格視覺核對＋異質審」狀態：本檔未經 L 級異質審查，屬官方值初鍵，
 *    上線前須由非作者對照官方 PDF 逐值複核。pricing-engine 以本檔為注入來源，本身不內建數字。
 */

/** 費率版本（以服務發生日選版本；此為 114/9/1 施行版）。 */
export const OFFICIAL_RATES_EFFECTIVE_FROM = '2025-09-01';
export const OFFICIAL_RATES_SOURCE = 'L0070059 附表二(FileId=0000398330)/附表五(FileId=0000398333)/第10條';

/** 照顧及專業服務（第1包）CMS 失能等級每月額度（元）。HIGH：附表二單欄、三方吻合。 */
export const CMS_MONTHLY_QUOTA: Record<number, number> = {
  2: 10020,
  3: 15460,
  4: 18580,
  5: 24100,
  6: 28070,
  7: 32090,
  8: 36180,
  // 第1級＝未失能、不給付（無額度）。
};

/** 喘息服務（第4包）年度上限（元）。HIGH：附表二。 */
export const RESPITE_ANNUAL_QUOTA = {
  level2to6: 32340,
  level7to8: 48510,
};

/** 輔具及居家無障礙（第3包）每3年額度（元）。HIGH：附表二 40,000/60,000。 */
export const ASSISTIVE_DEVICE_QUOTA = {
  group1Traditional: 40000, // 第一組 傳統輔具＋居家無障礙
  group2SmartTech: 60000, // 第二組 智慧科技輔具（115/7/1 起、與第一組二擇一；含無障礙改善上限待附表四之一確認）
};

/** 外籍看護家庭：第1包額度比率（第10條）。HIGH：官方條文。限用於非 BA 碼組合。 */
export const FOREIGN_CAREGIVER_QUOTA_RATIO = 0.30;

/**
 * 部分負擔比率（附表五）：身分三類。第一類＝低收入戶等(0%)、第二類＝中低收等、第三類＝一般戶。
 * HIGH：照顧及專業/喘息＝0/5/16、輔具＝0/10/30（附表五值＋研究吻合）。
 */
export const COPAY_RATIO = {
  careAndProfessional: { type1: 0.0, type2: 0.05, type3: 0.16 }, // 第1包 B/C
  respite: { type1: 0.0, type2: 0.05, type3: 0.16 }, // 第4包 G
  assistiveDevice: { type1: 0.0, type2: 0.10, type3: 0.30 }, // 第3包 E/F
};

/**
 * 🟠 待官方（未納入，禁臆造；需官方 PDF 逐格核對或另抓附表）：
 *  - 全碼表逐碼單價（附表四 FileId=0000398331「照顧組合表」BA/BB/CA-CD/DA/GA 等每碼元/單位）＝未取。
 *  - 交通接送（第2包 DA）各失能等級 × 分區單價：附表二僅見第2級分區 1,680/1,840/2,000/2,400，其餘級別/縣市核定價待取。
 *  - 原住民族地區及離島支付價差（附表四之一）＝未取。
 *  - 部分負擔附表五其他欄映射（抽取見 0/9/27、0/8/25、0/7/21 欄位，疑為交通/無障礙分項，精確包別映射待視覺核對）。
 */
export const PENDING_OFFICIAL = {
  chargeCodeUnitPrices: null, // 附表四逐碼單價
  transportZonePrices: null, // 交通各級×分區（僅第2級分區部分可見）
  remoteIslandSurcharge: null, // 附表四之一
  copayOtherPackages: null, // 附表五其他包精確映射
} as const;
