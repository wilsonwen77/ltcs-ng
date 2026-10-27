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

## 佈建後更新（2026-10-27 ~15:51 台北，Wilson 明示授權下載 4 套件）

控制中樞轉達 Wilson 明示授權「下載」，範圍僅限下列 4 套件做 L2 cache。
`provision-cache.sh`（`L2_PROVISION_AUTHORIZED=1`）exit 0，5 套件齊、皆合法 tgz。
sha256＝下載當下實測（trust-on-first-use），需對官方公布值覆核；原始記錄見 `packages/fhir-ig/l2/expected-assets.provisioned.json`。

| 套件#版本 | 來源 URL | sha256（TOFU 實測） | tgz | 狀態 |
|---|---|---|---|---|
| hl7.fhir.r4.core#4.0.1 | https://packages.fhir.org/hl7.fhir.r4.core/4.0.1 | `ebd7731df7d36b5b7d39d5fb6c9d77b44bb7fe5742f1a2e87f164738c3289d44` | 5046 entries | ✅ 已釘 |
| hl7.terminology.r4#7.4.0 | https://packages.fhir.org/hl7.terminology.r4/7.4.0 | `1dc558c204f5ee1f2b96ab9a8cd83d0811475b08a4e06a7c2bcea55d1ab116ed` | 4226 entries | ✅ 已釘 |
| hl7.fhir.uv.extensions.r4#5.3.0 | https://packages.fhir.org/hl7.fhir.uv.extensions.r4/5.3.0 | `dfbc3ac95df91ed845cc6b60920d2875f679361fa0e16f227cee93c4a9ab2104` | 1592 entries | ✅ 已釘 |
| tw.gov.mohw.twcore#1.0.0 | https://packages.fhir.org/tw.gov.mohw.twcore/1.0.0 | `a9ea37f16ea163b2c584ce7d423a5095587a1c027d0d4e4a5cdb0e7445e4932d` | 506 entries | ✅ 已釘 |
| tw.iii.ltc#1.1.0 | （自 infra/ig-packages/ 複製） | `6c6598da7610412821a5f3e9608322865d62d0a3b5e41571483aad021049b842` | 996 entries | ✅ 已釘 |

cache 位置：`packages/fhir-ig/l2/cache/`（本地釘版，不入 git＝見 .gitignore 決定；驗證當下 `--network none` 不再連網）。
🟡 未驗證項：上列 sha256 尚未對官方公布值逐一覆核（TOFU），列 unknown-until-cross-checked。
fresh 70/70+17/17 L2 驗證結果見同層 `run-<timestamp>/`（本次 run 另記）。

## 執行發現（2026-10-27 run×2，誠實記錄）

- **run-20261027T155216Z（第一次）**：全批 exit 1、無 result。根因＝validator 以 `-version 4.0.1` 載 R4 core 時走 package cache 路徑（`/home/ubuntu/.fhir/packages`，容器內空）去 package server 抓→`--network none` 擋下→`Unable to resolve package id hl7.fhir.r4.core#4.0.1`。fail-closed 正確未產假綠。
- **修**：把 5 套件解壓成 `~/.fhir/packages/<id>#<ver>/package/` 佈局（`l2/pkgcache/`）掛入容器 cache 路徑。
- **run-20261027T155810Z（第二次）**：R4 core 已離線載成功，但 validator 引擎 `initContext` **自動要求 `hl7.fhir.xver-extensions#0.1.0`**（跨版本擴充，引擎 bootstrap 相依，非 tw.iii.ltc 宣告相依）→ 離線擋下→`Unable to fetch: fhir.org`。全批 exit 1、無 result。
- **判定**：fresh 70/70+17/17 離線 L2 **仍 unknown（BLOCKED）**，缺第 5 個引擎相依套件 `hl7.fhir.xver-extensions#0.1.0`，超出控制中樞授權的 4 套件範圍→**不自行下載**，回報請求擴充授權。可能尚有其他引擎相依（執行前無法窮舉，誠實標不確定）。

## 引擎相依有界自動解（2026-10-27 ~16:15，控制中樞准有界方案 A）

`fill-engine-deps.sh`（離線探測→僅 HL7 官方才下載→記 sha256→解壓→重試）成功補 3 個：
| 套件#版本 | sha256（TOFU） | 來源 |
|---|---|---|
| hl7.fhir.xver-extensions#0.1.0 | `f3bb9fa2083402e88a02b41f433655274e8a1cca563211c8f7ba6fd0badf537a` | packages.fhir.org |
| hl7.terminology.r4#6.2.0 | `79404c9cc95491fc0155627cd039c401a6eb4748175328131e91b709a41300e2` | packages.fhir.org |
| hl7.fhir.uv.extensions.r4#5.2.0 | `b406e75575f05676559d0759770c5939d023ee72fb2ef38e0b3259328487720a` | packages.fhir.org |

控制中樞准 A（有界、同 trust class）後，放寬 allowlist 為 hl7.*、支援無版本套件（metadata→dist-tags.latest→釘該版），續解再補 4 個 HL7 套件、**引擎初始化收斂成功**（全 hl7.*、packages.fhir.org、sha256 已釘，界限 3 未再觸發）：
| 套件#版本 | sha256（TOFU） | 版本來源 |
|---|---|---|
| hl7.terminology#7.5.0 | `c54ebe534cd3f2474459eaed68e54c34f09b003766605b19e5552db376f2cc42` | dist-tags.latest（伺服器解出後立刻釘死） |
| hl7.fhir.uv.extensions#5.3.0 | `6e3a3f9929e05d2b813a3f98fa1ad2f5122fb6b2819fa73e6c5520002fb2c5b0` | dist-tags.latest |
| hl7.terminology.r5#7.1.0 | `473303108b5607aad7b910581739e8bbf3e61a625ed9e739c66e0ca597d4aefe` | 顯式 |
| hl7.fhir.uv.extensions.r5#5.2.0 | `e02fc6eff0f37c1611a35aa93ef9aaa3b55ab7371a5c96f4d2a5834106a13170` | 顯式 |

引擎 bootstrap 相依總計 7 個（上表 4 ＋前批 3：xver#0.1.0、terminology.r4#6.2.0、uv.extensions.r4#5.2.0），全釘於 expected-assets.lock.json engineBootstrapPackages。fresh L2 驗證結果見 run-<timestamp>/。

## 實際改檔（本輪）
- 新增 `docs/evidence/l2/asset-inventory-20261027.md`（本檔）。
- 新增 `packages/fhir-ig/l2/`：lock/provision/run-l2/README/fixtures（harness）。
- 佈建產生 `packages/fhir-ig/l2/cache/`（5 tgz）＋`expected-assets.provisioned.json`。
- 未改任何 profile JSON／產線 HAPI／infra。
