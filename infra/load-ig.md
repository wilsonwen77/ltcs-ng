# 載入 IG 套件到 HAPI FHIR

> 對象：`infra/ig-packages.lock.json` 鎖定的 conformance 基線套件。
> 目的：讓 HAPI 具備 TW Core / TW 長照 / SDC 的 StructureDefinition、ValueSet、SearchParameter，
> 以便後續 profile 驗證與 CapabilityStatement 產出（Codex P0 必補 #1）。

## 套件清單與可用性（實測 2026-10-22）
| 套件 | 版本 | 公開 registry | 載入方式 |
|---|---|---|---|
| hl7.fhir.r4.core | 4.0.1 | ✅ 200 | HAPI 內建 R4，通常免再載 |
| tw.gov.mohw.twcore | 1.0.0 | ✅ 200 | registry 直載 |
| hl7.fhir.uv.sdc | 3.0.0 | ✅ 200 | registry 直載 |
| **tw.iii.ltc** | **1.1.0** | ❌ **404** | **🔴 僅能本機 tarball（官方未上公開 registry）** |
| hl7.fhir.uv.extensions.r4 | 5.1.0 | 待測 | registry 直載（版本待確認）|

## 方法 A：docker-compose 設定自動安裝（推薦，可重現）
HAPI v7.4.0 支援啟動時安裝 IG。於 `hapi-fhir` service 的 environment 增加（屬 L 級設定變更，需重啟 HAPI）：
```yaml
    environment:
      # ...既有設定...
      hapi.fhir.implementationguides.twcore.name: tw.gov.mohw.twcore
      hapi.fhir.implementationguides.twcore.version: 1.0.0
      hapi.fhir.implementationguides.sdc.name: hl7.fhir.uv.sdc
      hapi.fhir.implementationguides.sdc.version: 3.0.0
      # tw.iii.ltc 無公開套件，見方法 C 用本機 tarball
```
重啟後 HAPI 會從 `packages.fhir.org` 下載並安裝。安裝後可查：
```bash
curl -s "http://localhost:8081/fhir/StructureDefinition?url:contains=mohw.twcore" | less
```
> ⚠️ 修改 compose environment 屬基礎設施設定變更：先備份、重啟前確認不影響同機其他容器、重啟後重跑 VERIFY。本次 PoC 尚未套用此段（避免未授權下載 + tw.iii.ltc 缺套件），標為下一步。

## 方法 B：執行期 POST（不重啟，適合快速試）
HAPI 若啟用 package registry，可用 `$install`：
```bash
curl -X POST "http://localhost:8081/fhir/\$install" \
  -H "Content-Type: application/fhir+json" \
  -d '{"resourceType":"Parameters","parameter":[
        {"name":"name","valueString":"tw.gov.mohw.twcore"},
        {"name":"version","valueString":"1.0.0"}]}'
```
> 預設映像未必開啟 package server endpoint；若回 404/501 改用方法 A。

## 方法 C：本機 tarball 載入（tw.iii.ltc 專用，🔴 必走此路）
因 `tw.iii.ltc#1.1.0` 不在公開 registry：
1. 向資策會/衛福部取得官方 `tw.iii.ltc-1.1.0.tgz`（FHIR NPM 套件格式）。
2. 放到 `infra/ig-local/tw.iii.ltc-1.1.0.tgz`（此目錄待建）。
3. compose 掛載並指向本機套件來源：
```yaml
    volumes:
      - ./ig-local:/data/ig-local:ro
    environment:
      hapi.fhir.implementationguides.ltc.packageUrl: file:///data/ig-local/tw.iii.ltc-1.1.0.tgz
      hapi.fhir.implementationguides.ltc.name: tw.iii.ltc
      hapi.fhir.implementationguides.ltc.version: 1.1.0
```
4. 重啟 HAPI 並驗證 LTC profile 是否就位。

## 補 integrity hash（完成 lock 檔鎖定）
下載每個套件 tarball 後：
```bash
curl -sL "https://packages.fhir.org/tw.gov.mohw.twcore/1.0.0" -o twcore.tgz
sha256sum twcore.tgz   # 將結果填入 ig-packages.lock.json 對應 sha256 欄
```
全部 hash 補齊後，把 lock 檔 integrity.verified 改為 true。

## 目前狀態（TODO 標記）
- 🟢 registry 連通性已測、載入方法已文件化。
- 🔴 TODO：實際安裝 IG（方法 A/C）尚未執行 — 原因：(1) tw.iii.ltc 缺公開套件須官方 tarball；(2) 線上下載 + 改 compose 重啟屬需授權動作，待 Wilson/主控確認後執行。
- 🟡 TODO：補齊 lock 檔 sha256、確認 SDC/Extensions 對 TW IG 的相依版本。
