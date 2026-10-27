# 藥品主檔資料目錄（drug-master）

本目錄的**資料本體不進 git**（見 `.gitignore`）：官方開放資料大檔（~22 萬列）＋ ETL 產物，週更可由 ETL 重建，避免 repo bloat。

## 重建方式

```bash
# 1) 下載官方原始檔到 raw/（gitignored）
#    23715 健保用藥品項（CSV 直出）
curl -sL "https://info.nhi.gov.tw/api/iode0000s01/Dataset?rId=A21030000I-E41001-001" -o raw/nhi-23715.csv
#    9122 全部藥品許可證 / 9117 仿單外盒 / 9120 外觀（皆 export/<id>/csv 實為 ZIP，解開取內層 *.csv）
curl -sL "https://data.fda.gov.tw/data/opendata/export/36/csv" -o raw/tfda-9122.zip && unzip -o raw/tfda-9122.zip -d raw/ex36 && cp raw/ex36/*.csv raw/tfda-9122.csv
curl -sL "https://data.fda.gov.tw/data/opendata/export/39/csv" -o raw/tfda-9117.zip && unzip -o raw/tfda-9117.zip -d raw/ex39 && cp raw/ex39/*.csv raw/tfda-9117.csv
curl -sL "https://data.fda.gov.tw/data/opendata/export/42/csv" -o raw/tfda-9120.zip && unzip -o raw/tfda-9120.zip -d raw/ex42 && cp raw/ex42/*.csv raw/tfda-9120.csv

# 2) 建主檔
cd ../../ && NODE_OPTIONS=--max-old-space-size=4096 npx ts-node --transpile-only src/medication/etl/build-master.ts
```

## 產物（gitignored）

- `master.ndjson` — 每行一 `DrugConcept`（健保藥碼為主鍵），供快選 API（step③）建本地索引。
- `CodeSystem-NHIDrugCode.populated.json` — FHIR CodeSystem（對齊 G 的 canonical/property 詞彙），供 HAPI terminology 上傳。
- `manifest.json` — 版本（建置日）、各來源筆數、dedupe、NHI↔TFDA join 命中率、殘留。

## 紅線

- 官方碼**只灌不捏造**：NHI 藥碼、ATC（23715 自帶）、許可證字號皆為官方原值；name-join 僅「唯一命中」才綁，未命中不硬湊。
- 連結（仿單/外盒/外觀圖）**只存連結字串、不存檔本體**。
- 來源授權 license=1（政府開放資料），週更。
