/**
 * P1 藥品子系統 FHIR 地基（結構＋種子，非全量 ETL）。
 *
 * 產出 output/：
 *  - CodeSystem-NHIDrugCode.json  健保藥碼(主 system)；content=not-present 空殼，官方碼待 ETL(data.gov.tw 23715)，不捏造。
 *  - CodeSystem-TFDALicense.json  許可證字號；content=fragment，種子=下方 10 筆【真實官方開放資料】(TFDA 9117)，全量待 ETL(9122)。
 *      每 concept 帶 property：外觀圖連結/仿單PDF/外盒PDF(連結型)、顏色/形狀/刻痕(結構化)；藥品屬性掛藥品碼層(控制中樞 2026-10-27)。
 *  - ValueSet-MedicationCode.json  compose NHIDrugCode+TFDALicense+ATC+RxNorm，extensible，供 MedicationStatement.medication 綁定。
 *
 * ⚠️ 官方碼(健保/ATC/RxNorm 實際碼)＝紅線不捏造；NHI 空殼、ATC/RxNorm 僅宣告 system、TFDA 用真實開放資料種子。
 * Usage: tsx src/generateMedication.ts
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { IG, igDate } from "./conformance";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "output");
void __dirname;
const date = igDate();
const writeJson = (p: string, o: unknown) => writeFileSync(p, JSON.stringify(o, null, 2) + "\n", "utf8");

const ATC_SYSTEM = "http://www.whocc.no/atc";
const RXNORM_SYSTEM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const csUrl = (n: string) => `${IG.canonicalBase}/CodeSystem/${n}`;
const vsUrl = (n: string) => `${IG.canonicalBase}/ValueSet/${n}`;

/** 共用 property 定義（藥品外觀/仿單屬性，掛藥品碼層）。
 *  R4 CodeSystem.property.type 僅允許 code/Coding/string/integer/boolean/dateTime/decimal（無 uri）→ 連結以 string 存(URL 字串)。 */
const DRUG_PROPERTIES = [
  { code: "appearance-image-url", type: "string", description: "外觀圖連結 URL(TFDA 9120 外觀圖檔；只存連結字串、不存檔本體)" },
  { code: "leaflet-pdf-url", type: "string", description: "仿單 PDF 連結 URL(TFDA 9117；只存連結字串)" },
  { code: "outerbox-pdf-url", type: "string", description: "外盒 PDF 連結 URL(TFDA 9117；只存連結字串)" },
  { code: "appearance-color", type: "string", description: "外觀顏色(TFDA 9120)" },
  { code: "appearance-shape", type: "string", description: "外觀形狀(TFDA 9120)" },
  { code: "appearance-scoring", type: "string", description: "刻痕(TFDA 9120)" },
  { code: "english-name", type: "string", description: "英文品名" },
];

/** 【真實官方開放資料種子】TFDA 9117（infra/drug-data-samples/samples-10.json，Lane-I 10/27 實測）。非捏造。 */
const TFDA_SEED: { license: string; nameZh: string; nameEn: string; leaflet: string; outerbox: string }[] = [
  { license: "內衛成製字第000039號", nameZh: "黃藥水０．２％", nameEn: "RIVANOL SOLUTION 0.2%", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_685ee028-aa15-4fad-b9f5-faffbed77e55?c=2", outerbox: "" },
  { license: "內衛成製字第000040號", nameZh: "雙氧水3%", nameEn: "Hydrogen Peroxide Solution 3%", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_12e7bd12-e2ac-4593-9e33-fd32032535de?c=2", outerbox: "" },
  { license: "內衛成製字第000044號", nameZh: "複方煤溜油酚溶液\"洸洋\"", nameEn: "LIQUOR CRESOLIS SAPONATUS \"K.Y.\"", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_b3bba93f-388c-44b7-bdbc-213cd367f6fc?c=2", outerbox: "" },
  { license: "內衛成製字第000049號", nameZh: "美克沙而", nameEn: "MIKEZOL DISINFECTANT", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_70558700-563a-4a19-8994-739f32596bb0?c=2", outerbox: "" },
  { license: "內衛成製字第000061號", nameZh: "撒隆巴斯", nameEn: "SALINPAS", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_fdfb8257-9813-4e42-a49b-72a1c57c9b07?c=2", outerbox: "" },
  { license: "內衛成製字第000075號", nameZh: "\"福元\"蘇打錠500毫克", nameEn: "SODIUM BICARBONATE TABLETS \"F.Y.\"", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_00cfcf5c-d586-48c2-85b6-51133a59a9d1?c=2", outerbox: "https://mcp.fda.gov.tw/insert/lablefiles/35cefae3-8884-49ee-bb88-75e2088f146b_0?c=2" },
  { license: "內衛成製字第000093號", nameZh: "\"美\"利風油", nameEn: "LIHONYU", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_7a88eb09-34d9-41b0-9599-0039df13d4da?c=2", outerbox: "https://mcp.fda.gov.tw/insert/lablefiles/257ffce4-0c5b-4b88-8578-16622064b151_0?c=2" },
  { license: "內衛成製字第000114號", nameZh: "皮樂軟膏", nameEn: "PILU OINTMENT", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_5c6e9101-c192-487b-9a58-1b71264172c3?c=2", outerbox: "https://mcp.fda.gov.tw/insert/lablefiles/4a9e73fe-4621-4ec2-bb5e-f6d5f6fc10d6_0?c=2" },
  { license: "內衛成製字第000141號", nameZh: "益風糖衣錠", nameEn: "YCOLE-N COATED TABLETS", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_1ab12548-82ff-4122-b5e5-858d3ea668d1?c=2", outerbox: "" },
  { license: "內衛成製字第000154號", nameZh: "正腸錠", nameEn: "CHENCHAN TABLETS \"C.M.\"", leaflet: "https://mcp.fda.gov.tw/insert/pdfcasefile/i_bc031e1e-610e-4c58-a6c0-2cd627267d2e?c=2", outerbox: "https://mcp.fda.gov.tw/insert/lablefiles/0f4a1b00-fdf5-4631-b832-f114de20fdc3_0?c=2" },
];

function base(name: string, title: string) {
  return { resourceType: "CodeSystem", id: `ltcs-${name}`, url: csUrl(name), version: IG.version, name, title,
    status: "draft", experimental: true, date, publisher: IG.publisher, caseSensitive: true, property: DRUG_PROPERTIES };
}

// NHIDrugCode：健保藥碼主 system，空殼(content=not-present)，官方碼待 ETL(23715)，不捏造種子。
writeJson(resolve(outDir, "CodeSystem-NHIDrugCode.json"), {
  ...base("NHIDrugCode", "LTCS-NG 健保藥碼 CodeSystem (空殼，官方碼待 ETL)"),
  description: "健保藥碼主 CodeSystem。content=not-present：官方健保藥碼由 ETL 自 data.gov.tw/23715(~22萬筆)灌入；本檔僅宣告 system、不列舉、不捏造(殘留)。",
  content: "not-present",
  valueSet: vsUrl("NHIDrugCode"),
});
// NHIDrugCode 自身 VS(全碼)，供 $expand/pairing；空殼。
writeJson(resolve(outDir, "ValueSet-NHIDrugCode.json"), {
  resourceType: "ValueSet", id: "ltcs-NHIDrugCode", url: vsUrl("NHIDrugCode"), version: IG.version, name: "NHIDrugCode",
  title: "LTCS-NG 健保藥碼 ValueSet", status: "draft", experimental: true, date, publisher: IG.publisher,
  // NHI 資料版號由 ETL 內容 hash 決定，不可釘到 IG 空殼版號。
  compose: { include: [{ system: csUrl("NHIDrugCode") }] },
});

// TFDALicense：許可證字號，content=fragment，10 筆真實種子＋property(仿單/外盒真實連結)。
writeJson(resolve(outDir, "CodeSystem-TFDALicense.json"), {
  ...base("TFDALicense", "LTCS-NG TFDA 許可證字號 CodeSystem (種子，全量待 ETL)"),
  description: "TFDA 許可證字號 CodeSystem。content=fragment：本檔僅含 " + TFDA_SEED.length + " 筆真實官方開放資料種子(TFDA 9117)；"
    + "全量許可證由 ETL 自 data.gov.tw/9122(~7萬西藥)灌入(殘留)；外觀顏色/形狀/刻痕(9120)與健保碼對照待 ETL。"
    + "fragment 未列舉之碼＝未載入(非無效)。count 省略(R4 count=全系統總數，種子階段未知)。",
  content: "fragment",
  valueSet: vsUrl("TFDALicense"),
  concept: TFDA_SEED.map((d) => ({
    code: d.license, display: d.nameZh,
    property: [
      { code: "english-name", valueString: d.nameEn },
      { code: "leaflet-pdf-url", valueString: d.leaflet },
      ...(d.outerbox ? [{ code: "outerbox-pdf-url", valueString: d.outerbox }] : []),
    ],
  })),
});
writeJson(resolve(outDir, "ValueSet-TFDALicense.json"), {
  resourceType: "ValueSet", id: "ltcs-TFDALicense", url: vsUrl("TFDALicense"), version: IG.version, name: "TFDALicense",
  title: "LTCS-NG TFDA 許可證字號 ValueSet", status: "draft", experimental: true, date, publisher: IG.publisher,
  compose: { include: [{ system: csUrl("TFDALicense"), version: IG.version }] },
});

// MedicationCode：多重編碼綁定用 VS，compose 健保碼(主)+TFDA+ATC+RxNorm；extensible。
writeJson(resolve(outDir, "ValueSet-MedicationCode.json"), {
  resourceType: "ValueSet", id: "ltcs-MedicationCode", url: vsUrl("MedicationCode"), version: IG.version, name: "MedicationCode",
  title: "LTCS-NG 藥品編碼 ValueSet (健保/TFDA/ATC/RxNorm 多重編碼，extensible)", status: "draft", experimental: true, date, publisher: IG.publisher,
  description: "MedicationStatement.medication[x] 綁定(extensible)。實例以 CodeableConcept.coding[] 多重編碼：健保碼(主)+ATC(治療分類)+RxNorm(國際)。官方碼待 ETL，不捏造。",
  compose: { include: [
    // 使用部署時的完整 ETL CodeSystem；不得釘到 IG not-present 空殼版號。
    { system: csUrl("NHIDrugCode") },
    { system: csUrl("TFDALicense"), version: IG.version },
    { system: ATC_SYSTEM },
    { system: RXNORM_SYSTEM },
  ] },
});

console.log(`[medication] wrote NHIDrugCode(not-present 空殼)+TFDALicense(fragment,${TFDA_SEED.length} 真種子+property)+MedicationCode VS(compose NHI/TFDA/ATC/RxNorm). 官方碼待 ETL、不捏造。`);
