/**
 * 四包錢給付碼表（附表四「照顧組合表」）官方單價。
 * 來源：全國法規 L0070059 附表四 PDF FileId=0000398331（控制中樞本機 pdftotext 解壓、非捏造）。
 *   https://law.moj.gov.tw/LawClass/LawGetFile.ashx?FileId=0000398331&lan=C
 * 生效：114/9/1 版。unitPrice=一般地區價、remoteIslandPrice=原住民族地區及離島價。
 * 信心：以下 66 碼為確定性解析＋合理性自檢（原民價≥一般價、1~99999）通過者＝HIGH。
 * ✅ 異質審（獨立子代理 pdftotext 逐值複核）＝費率＋原 60 碼零 Discrepancy（2026-11-03）；
 *    另補錄 6 碼（GA05/GA06/BA09a/BB02/BB03/BA17d2，附附表四行證據）＝共 66 碼。
 * 🟠 仍 pending：BB07（附表四須 1.2x 反推、維持待核）、DA 交通接送（各縣市×分區核定、格式不同）。
 * ℹ️ E 系碼（EA01/EB03/ED01/ED02/ED03/ED06/EE02/EE03/EE04/EE05/EF01/EF02/EF03）＝附表四 E 系格式為
 *    「補助上限＋最低使用年限(年)」、無原民離島價欄（原民差在附表四之一），故「正確地」不納入本單價表＝非誤抽。
 * ⚠️ 官方值上線前仍須非作者對照 PDF 最終複核（本輪異質審已逐值複核費率＋原 60 碼零不符）。
 */
export interface ChargeCodePrice {
  code: string;
  unitPrice: number;
  remoteIslandPrice: number;
}

export const CHARGE_CODE_PRICES: ChargeCodePrice[] = [
  {
    "code": "AA01",
    "unitPrice": 1700,
    "remoteIslandPrice": 2040
  },
  {
    "code": "AA03",
    "unitPrice": 600,
    "remoteIslandPrice": 720
  },
  {
    "code": "AA04",
    "unitPrice": 1200,
    "remoteIslandPrice": 1440
  },
  {
    "code": "AA06",
    "unitPrice": 200,
    "remoteIslandPrice": 240
  },
  {
    "code": "AA07",
    "unitPrice": 760,
    "remoteIslandPrice": 915
  },
  {
    "code": "AA08",
    "unitPrice": 385,
    "remoteIslandPrice": 465
  },
  {
    "code": "AA09",
    "unitPrice": 770,
    "remoteIslandPrice": 925
  },
  {
    "code": "AA10",
    "unitPrice": 1000,
    "remoteIslandPrice": 1200
  },
  {
    "code": "AA12",
    "unitPrice": 1500,
    "remoteIslandPrice": 1800
  },
  {
    "code": "BA01",
    "unitPrice": 260,
    "remoteIslandPrice": 310
  },
  {
    "code": "BA02",
    "unitPrice": 195,
    "remoteIslandPrice": 235
  },
  {
    "code": "BA03",
    "unitPrice": 35,
    "remoteIslandPrice": 40
  },
  {
    "code": "BA04",
    "unitPrice": 130,
    "remoteIslandPrice": 155
  },
  {
    "code": "BA05",
    "unitPrice": 310,
    "remoteIslandPrice": 370
  },
  {
    "code": "BA07",
    "unitPrice": 325,
    "remoteIslandPrice": 385
  },
  {
    "code": "BA08",
    "unitPrice": 500,
    "remoteIslandPrice": 600
  },
  {
    "code": "BA09",
    "unitPrice": 2200,
    "remoteIslandPrice": 2640
  },
  {
    "code": "BA10",
    "unitPrice": 155,
    "remoteIslandPrice": 190
  },
  {
    "code": "BA11",
    "unitPrice": 195,
    "remoteIslandPrice": 235
  },
  {
    "code": "BA12",
    "unitPrice": 130,
    "remoteIslandPrice": 155
  },
  {
    "code": "BA13",
    "unitPrice": 195,
    "remoteIslandPrice": 235
  },
  {
    "code": "BA14",
    "unitPrice": 685,
    "remoteIslandPrice": 825
  },
  {
    "code": "BA15",
    "unitPrice": 195,
    "remoteIslandPrice": 235
  },
  {
    "code": "BA16",
    "unitPrice": 130,
    "remoteIslandPrice": 155
  },
  {
    "code": "BA17a",
    "unitPrice": 75,
    "remoteIslandPrice": 90
  },
  {
    "code": "BA17b",
    "unitPrice": 65,
    "remoteIslandPrice": 80
  },
  {
    "code": "BA17c",
    "unitPrice": 50,
    "remoteIslandPrice": 60
  },
  {
    "code": "BA17d1",
    "unitPrice": 50,
    "remoteIslandPrice": 60
  },
  {
    "code": "BA17e",
    "unitPrice": 50,
    "remoteIslandPrice": 60
  },
  {
    "code": "BA18",
    "unitPrice": 200,
    "remoteIslandPrice": 240
  },
  {
    "code": "BA20",
    "unitPrice": 175,
    "remoteIslandPrice": 210
  },
  {
    "code": "BA22",
    "unitPrice": 130,
    "remoteIslandPrice": 160
  },
  {
    "code": "BA23",
    "unitPrice": 200,
    "remoteIslandPrice": 240
  },
  {
    "code": "BA24",
    "unitPrice": 220,
    "remoteIslandPrice": 265
  },
  {
    "code": "BB01",
    "unitPrice": 675,
    "remoteIslandPrice": 810
  },
  {
    "code": "BB04",
    "unitPrice": 420,
    "remoteIslandPrice": 505
  },
  {
    "code": "BB05",
    "unitPrice": 920,
    "remoteIslandPrice": 1105
  },
  {
    "code": "BB08",
    "unitPrice": 525,
    "remoteIslandPrice": 630
  },
  {
    "code": "BB09",
    "unitPrice": 1130,
    "remoteIslandPrice": 1355
  },
  {
    "code": "BB11",
    "unitPrice": 1210,
    "remoteIslandPrice": 1450
  },
  {
    "code": "BB12",
    "unitPrice": 605,
    "remoteIslandPrice": 725
  },
  {
    "code": "BB14",
    "unitPrice": 1285,
    "remoteIslandPrice": 1540
  },
  {
    "code": "BC01",
    "unitPrice": 625,
    "remoteIslandPrice": 750
  },
  {
    "code": "BC02",
    "unitPrice": 315,
    "remoteIslandPrice": 375
  },
  {
    "code": "BC03",
    "unitPrice": 760,
    "remoteIslandPrice": 915
  },
  {
    "code": "BC04",
    "unitPrice": 380,
    "remoteIslandPrice": 460
  },
  {
    "code": "BC05",
    "unitPrice": 785,
    "remoteIslandPrice": 945
  },
  {
    "code": "BC08",
    "unitPrice": 880,
    "remoteIslandPrice": 1055
  },
  {
    "code": "BC10",
    "unitPrice": 440,
    "remoteIslandPrice": 530
  },
  {
    "code": "BD02",
    "unitPrice": 150,
    "remoteIslandPrice": 180
  },
  {
    "code": "BD03",
    "unitPrice": 115,
    "remoteIslandPrice": 140
  },
  {
    "code": "CA08",
    "unitPrice": 6000,
    "remoteIslandPrice": 7200
  },
  {
    "code": "CB01a",
    "unitPrice": 4500,
    "remoteIslandPrice": 5400
  },
  {
    "code": "CB03",
    "unitPrice": 4500,
    "remoteIslandPrice": 5400
  },
  {
    "code": "CB04",
    "unitPrice": 9000,
    "remoteIslandPrice": 10800
  },
  {
    "code": "CD02",
    "unitPrice": 6000,
    "remoteIslandPrice": 7200
  },
  {
    "code": "GA03",
    "unitPrice": 1250,
    "remoteIslandPrice": 1500
  },
  {
    "code": "GA04",
    "unitPrice": 625,
    "remoteIslandPrice": 750
  },
  {
    "code": "GA07",
    "unitPrice": 170,
    "remoteIslandPrice": 205
  },
  {
    "code": "GA09",
    "unitPrice": 770,
    "remoteIslandPrice": 925
  },
  // ── 異質審補錄（獨立子代理 pdftotext 逐值複核、附表四行證據，2026-11-03；值由控制中樞提供、逐字轉錄）──
  { "code": "GA05", "unitPrice": 2310, "remoteIslandPrice": 2775 }, // 機構住宿喘息（t4 line1821-1822）
  { "code": "GA06", "unitPrice": 2000, "remoteIslandPrice": 2400 }, // 小規模多機能夜間喘息（line1823-1824）
  { "code": "BA09a", "unitPrice": 2500, "remoteIslandPrice": 3000 }, // line645
  { "code": "BB02", "unitPrice": 340, "remoteIslandPrice": 405 }, // 日照半日第1型
  { "code": "BB03", "unitPrice": 840, "remoteIslandPrice": 1005 }, // 日照全日第2型
  { "code": "BA17d2", "unitPrice": 50, "remoteIslandPrice": 60 },
  // ── CR-10 B 擴碼（C 系專業服務碼；控制中樞附表四 PDF＋PyMuPDF＋異質審子代理＋NG0 四方交叉逐值零不符，2026-11-20）──
  //   ⚠️ 既存 5 碼（CA08/CB01a/CB03/CB04/CD02）已在上方原始主體、值與 verified 完全相符，**不重加**（避免重複碼）；本批只 append 3 真新碼。
  { "code": "CA07", "unitPrice": 4500, "remoteIslandPrice": 5400 },
  { "code": "CB02", "unitPrice": 9000, "remoteIslandPrice": 10800 },
  { "code": "CC01", "unitPrice": 2000, "remoteIslandPrice": 2400 }
];

/**
 * 仍待官方複核後補價（真正 pending）：BB07＝附表四須 1.2x 反推（維持待核，禁臆造）。
 * （DA 交通接送為各縣市×分區核定、格式不同，於檔頭註明；E 系碼為格式不同「正確不納入」、非 pending，見檔頭。）
 */
export const CHARGE_CODE_PRICES_PENDING_REVIEW: string[] = ["BB07"];
