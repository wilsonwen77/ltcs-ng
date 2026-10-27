// P1 藥品子系統 mock 主檔（mock-first；真資料待 p0b ETL 健保+TFDA 開放資料後換）。
// 🔴 不自建藥品庫、不捏造碼：此為「開發用樣本」，欄位對齊 SPEC §一/§五（健保藥碼/許可證/中英名/劑型/劑量/廠商/ATC）。
// 外觀圖(appearance.imageUrl)/仿單(monographPdfUrl)/外盒(cartonPdfUrl) 皆為 mock 佔位連結；
// 真實連結來源＝食藥署「藥品外觀資料集」(9120) 與「仿單或外盒資料集」(9117)，由 p0b/Lane-I 接線時填入。
// usageRank：數字越小＝越常用（排序用；真實由「在用清單/常用度」統計取代）。
// 僅保留為測試／設計 fixture；production API 不再 import 此檔，也不得由它產生 FHIR Coding。
export const MEDICATION_MOCK = [
  {
    nhiCode: 'A000001100', licenseNo: '衛署藥製字第012345號', nameZh: '普拿疼 500 毫克 錠', nameEn: 'Panadol 500mg Tablet',
    form: '錠劑', dose: '500', doseUnit: 'mg', manufacturer: '荷商葛蘭素史克', atcCode: 'N02BE01', atcLabel: '乙醯胺酚（解熱鎮痛）',
    ingredients: ['Acetaminophen'], usageRank: 1, highAlert: false, controlled: false,
    appearance: { color: '白色', shape: '圓形', mark: 'P 500', sizeMm: 11, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'B023456789', licenseNo: '衛署藥輸字第023456號', nameZh: '脈優 5 毫克 錠', nameEn: 'Norvasc 5mg Tablet',
    form: '錠劑', dose: '5', doseUnit: 'mg', manufacturer: '輝瑞', atcCode: 'C08CA01', atcLabel: '胺氯地平（鈣離子阻斷）',
    ingredients: ['Amlodipine'], usageRank: 2, highAlert: false, controlled: false,
    appearance: { color: '白色', shape: '八角形', mark: 'NRV 5', sizeMm: 8, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'C034567890', licenseNo: '衛署藥製字第034567號', nameZh: '可化凝 5 毫克 錠', nameEn: 'Warfarin 5mg Tablet',
    form: '錠劑', dose: '5', doseUnit: 'mg', manufacturer: '信東生技', atcCode: 'B01AA03', atcLabel: '華法林（抗凝血）',
    ingredients: ['Warfarin'], usageRank: 8, highAlert: true, controlled: false,
    appearance: { color: '桃紅色', shape: '圓形', mark: 'W5', sizeMm: 7, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'D045678901', licenseNo: '衛署藥製字第045678號', nameZh: '定喘樂 吸入劑', nameEn: 'Berotec Inhaler',
    form: '吸入劑', dose: '100', doseUnit: 'ug', manufacturer: '百靈佳殷格翰', atcCode: 'R03AC04', atcLabel: '非諾特羅（支氣管擴張）',
    ingredients: ['Fenoterol'], usageRank: 20, highAlert: false, controlled: false,
    appearance: { color: '藍色', shape: '噴霧瓶', mark: null, sizeMm: null, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'E056789012', licenseNo: '衛署藥製字第056789號', nameZh: '美得康 500 毫克 錠', nameEn: 'Metformin 500mg Tablet',
    form: '錠劑', dose: '500', doseUnit: 'mg', manufacturer: '健亞生技', atcCode: 'A10BA02', atcLabel: '二甲雙胍（降血糖）',
    ingredients: ['Metformin'], usageRank: 3, highAlert: false, controlled: false,
    appearance: { color: '白色', shape: '橢圓形', mark: 'MET 500', sizeMm: 13, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'F067890123', licenseNo: '衛署藥製字第067890號', nameZh: '氟西汀 20 毫克 膠囊', nameEn: 'Fluoxetine 20mg Capsule',
    form: '膠囊劑', dose: '20', doseUnit: 'mg', manufacturer: '生達化學', atcCode: 'N06AB03', atcLabel: '氟西汀（抗憂鬱 SSRI）',
    ingredients: ['Fluoxetine'], usageRank: 15, highAlert: false, controlled: false,
    appearance: { color: '綠白色', shape: '膠囊', mark: 'FLX 20', sizeMm: 16, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'G078901234', licenseNo: '管制藥品許可證第078901號', nameZh: '嗎啡 10 毫克 注射劑', nameEn: 'Morphine 10mg Injection',
    form: '注射劑', dose: '10', doseUnit: 'mg', manufacturer: '衛福部食藥署', atcCode: 'N02AA01', atcLabel: '嗎啡（鴉片類止痛）',
    ingredients: ['Morphine'], usageRank: 40, highAlert: true, controlled: true,
    appearance: { color: '無色澄清', shape: '安瓶', mark: null, sizeMm: null, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'H089012345', licenseNo: '衛署藥製字第089012號', nameZh: '腸胃適 10 毫克 錠', nameEn: 'Domperidone 10mg Tablet',
    form: '錠劑', dose: '10', doseUnit: 'mg', manufacturer: '永信藥品', atcCode: 'A03FA03', atcLabel: '多潘立酮（止吐促腸動）',
    ingredients: ['Domperidone'], usageRank: 10, highAlert: false, controlled: false,
    appearance: { color: '白色', shape: '圓形', mark: 'DOM', sizeMm: 7, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'I090123456', licenseNo: '衛署藥輸字第090123號', nameZh: '立普妥 20 毫克 膜衣錠', nameEn: 'Lipitor 20mg Film-coated Tablet',
    form: '膜衣錠', dose: '20', doseUnit: 'mg', manufacturer: '輝瑞', atcCode: 'C10AA05', atcLabel: '阿托伐他汀（降血脂）',
    ingredients: ['Atorvastatin'], usageRank: 4, highAlert: false, controlled: false,
    appearance: { color: '白色', shape: '橢圓形', mark: 'PD 156', sizeMm: 11, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'J001234567', licenseNo: '衛署藥製字第001234號', nameZh: '鎮頑癲 100 毫克 錠', nameEn: 'Phenytoin 100mg Tablet',
    form: '錠劑', dose: '100', doseUnit: 'mg', manufacturer: '生達化學', atcCode: 'N03AB02', atcLabel: '苯妥英（抗癲癇）',
    ingredients: ['Phenytoin'], usageRank: 25, highAlert: true, controlled: false,
    appearance: { color: '白色', shape: '圓形', mark: 'PHT', sizeMm: 9, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'K012345678', licenseNo: '衛署藥製字第012340號', nameZh: '安柏寧 0.5 毫克 錠', nameEn: 'Alprazolam 0.5mg Tablet',
    form: '錠劑', dose: '0.5', doseUnit: 'mg', manufacturer: '瑞安大藥廠', atcCode: 'N05BA12', atcLabel: '阿普唑侖（抗焦慮）',
    ingredients: ['Alprazolam'], usageRank: 30, highAlert: false, controlled: true,
    appearance: { color: '白色', shape: '橢圓形', mark: 'A 0.5', sizeMm: 8, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
  {
    nhiCode: 'L023456780', licenseNo: '衛署藥輸字第023450號', nameZh: '可寧錠 25 毫克', nameEn: 'Captopril 25mg Tablet',
    form: '錠劑', dose: '25', doseUnit: 'mg', manufacturer: '中化製藥', atcCode: 'C09AA01', atcLabel: '卡托普利（ACE 抑制劑）',
    ingredients: ['Captopril'], usageRank: 12, highAlert: false, controlled: false,
    appearance: { color: '白色', shape: '方形', mark: 'CAP 25', sizeMm: 7, imageUrl: null },
    monographPdfUrl: null, cartonPdfUrl: null,
  },
] as const;
