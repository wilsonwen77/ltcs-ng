# Task D — 官方 FHIR L2 離線驗證：資產盤點（fresh）

- Task: ltcs-ng-10pm-d-l2 / writer claude-10pm-d-l2（worker-g）
- 盤點時間: 2026-10-27（台北）台北 ~15:40
- 封包: docs/task-packets/claude-10pm-20261027/packet-d-l2.json
- 寫者範圍: packages/** + docs/evidence/l2/**（禁 backend/frontend/infra）
- 封包 nextAction = inspect validator assets；stopCondition = 缺 jar/cache/hash 即 unknown
- host HEAD 盤點時 = 8718fac（封包 sourceRevision=05822ed，樹已被其他 lane 推進）

## 實測資產（命令 + 結果）

| 資產 | 狀態 | 證據 |
|---|---|---|
| java runtime | ✅ 容器內 openjdk 17.0.20.1 | `docker run --network none --entrypoint sh ltcsng-validator:7.0.3 -c 'java -version'` |
| validator jar | ✅ `/validator/validator_cli.jar` | 映像 `ltcsng-validator:7.0.3` entrypoint=`java -jar /validator/validator_cli.jar` |
| validator 版本 | ✅ **7.0.3**（Git# 28e9fac6, built 2026-10-21T16:46:58Z） | `java -jar validator_cli.jar`（version 字串） |
| jar sha256 | ✅ `57aa43fb40cec5de41def81c927725fd85908eeb71509b7f9313e04d9b8ec79b` | `sha256sum /validator/validator_cli.jar`（容器內，network none） |
| tw.iii.ltc#1.1.0 | ✅ `infra/ig-packages/tw.iii.ltc.tgz`（5,730,311 B，sha256 `6c6598da...49b842`） | README + `tar -xzO package/package.json` |
| hl7.fhir.r4.core#4.0.1 | 🔴 **缺** | 映像無 /root/.fhir/packages；repo 無 tgz |
| hl7.terminology.r4#7.4.0 | 🔴 **缺** | 同上 |
| hl7.fhir.uv.extensions.r4#5.3.0 | 🔴 **缺** | 同上 |
| tw.gov.mohw.twcore#1.0.0 | 🔴 **缺** | 同上 |
| 映像內烘焙 IG cache | 🔴 無 | `ls /root/.fhir/packages ~/.fhir/packages` 皆空 |
| docker volume FHIR cache | 🔴 無 | `docker volume ls` 僅 fs60b-composer-cache / ltcsng_m2cache |

tw.iii.ltc#1.1.0 宣告相依：hl7.fhir.r4.core#4.0.1、hl7.terminology.r4#7.4.0、hl7.fhir.uv.extensions.r4#5.3.0、tw.gov.mohw.twcore#1.0.0（來源 tw.iii.ltc.tgz 內 package.json）。

## 判定（依封包 stopCondition）

🔴 **fresh 70/70 profiles + 17/17 extensions 離線（network none）L2 = 目前 BLOCKED／unknown**：
5 個必要離線套件缺 4 個（r4.core / terminology.r4 / uv.extensions.r4 / twcore）。
`--network none` 下 validator 無法解析 base R4 與 TW 基礎 profile → 70 張全報錯，非真實 conformance 結果。
依封包「缺 cache 即 unknown，不猜」，**不產生臆測綠燈、不以歷史 62/62 冒充 fresh**。

## 阻擋點與待決（需控制中樞／Wilson 裁定）

1. 要離線驗證，須先把缺的 4 套件灌成釘版 cache；**取得需一次性連網下載**（官方 packages2.fhir.org / tx.fhir.org），與「network none」只在「驗證當下離線」相容、但 provisioning 當下需連網，且下載屬權限閘動作。
2. `infra/ig-packages/README.md` 載明 **Wilson 2026-10-22 指示「最後再補、暫緩載入 HAPI/profile 驗證」**——是否現在就全量載入 IG，屬 Wilson 層決定。
3. 歷史「62/62（2026-10-24 Lane-I）」與 README「尚未跑 profile 驗證」似有出入；該 62/62 是否載入完整 TW IG context 待與 Lane-I 對帳；無論如何不作本輪 fresh。

## 未驗證項（unknown，不猜）
- 70/70 profiles fresh exit 0：unknown（缺 cache）
- 17/17 extensions fresh exit 0：unknown（缺 cache）
- 藥品 CS/VS allow/deny/mutation（D2）：unknown（同一驗證器，缺 cache）

## 實際改檔（本輪）
- 新增本檔 `docs/evidence/l2/asset-inventory-20261027.md`（唯一改動；未改任何 profile/產線/infra）。
