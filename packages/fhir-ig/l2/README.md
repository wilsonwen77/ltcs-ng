# Task D — 官方 FHIR L2 離線驗證 harness

> worker-g / ltcs-ng-10pm-d-l2｜2026-10-27｜方案 C（控制中樞裁定）
> 本輪只交「盤點＋unknown 判定＋harness」；**不下載、不動 profile/產線/infra**。
> Wilson 一解禁，即可一鍵：抓 4 套件→校 sha256→釘 cache→跑 fresh 70/70+17/17。

## 檔案
| 檔 | 作用 | 連網? | 預設 |
|---|---|---|---|
| `expected-assets.lock.json` | 釘版資產鎖：validator jar sha256、5 套件清單與已知 hash（缺的 4 個標 null 待下載後釘） | 否 | — |
| `provision-cache.sh` | **權限閘**：下載 4 缺套件＋複製 tw.iii.ltc 進 `cache/`，TOFU 記 sha256 | **是** | 拒跑，需 `L2_PROVISION_AUTHORIZED=1` |
| `run-l2.sh` | 離線驗證主腳本：`--network none`＋非 root＋校 jar hash，驗 70 profiles／17 extensions／藥品 CS-VS allow-deny-mutation | 否 | fail-closed |
| `fixtures/med-{allow,deny,mutation}.json` | D2 藥品實例：allow 期望 exit 0、deny/mutation 期望非 0 | — | — |
| `cache/`（執行時產生） | 5 個釘版 `.tgz` 離線套件 | — | 佈建後才有 |

## 現況（2026-10-27 盤點）
- ✅ validator `ltcsng-validator:7.0.3`（jar sha256 `57aa43fb…ec79b`、容器 java17、network none 可跑）
- ✅ `tw.iii.ltc#1.1.0`（`infra/ig-packages/tw.iii.ltc.tgz`）
- 🔴 缺 4 離線套件：`hl7.fhir.r4.core#4.0.1`、`hl7.terminology.r4#7.4.0`、`hl7.fhir.uv.extensions.r4#5.3.0`、`tw.gov.mohw.twcore#1.0.0`
- ⇒ 依封包 stopCondition：fresh 70/70+17/17 離線 L2 **目前 unknown（BLOCKED）**，不以歷史 62/62 冒充。

## 一鍵流程（Wilson 解禁「最後再補」＋授權下載後）
```bash
cd packages/fhir-ig/l2
L2_PROVISION_AUTHORIZED=1 bash provision-cache.sh   # 連網一次，釘版 cache + TOFU sha256
bash run-l2.sh                                       # 離線驗證，fresh 證據寫 docs/evidence/l2/run-<ts>/
```
- provision 後請人工/hub 把 `expected-assets.provisioned.json` 的 obtainedSha256 對官方公布值覆核，再補進 lock。
- `run-l2.sh` 產出：每批 `*.stdout/stderr/exitcode` + `result-*.json` + `status.json`（含 jarSha256、network=none、runUid、各批 exit、pass 布林）。

## 誠實限制（不得用來換綠燈）
- `-tx n/a`：離線不連 terminology server，故「碼是否存在於外部碼表(ATC/RxNorm/SNOMED)」不被完整檢查；結構/profile/綁定 cardinality 仍驗。完整 terminology 需線上 tx 或本地 tx 快照（另列殘留）。
- 缺套件的 sha256 目前 null：下載前無官方公布 hash 可釘，採 TOFU；屬已知弱點，待覆核。
- 本 harness 覆蓋封包指定的 70 clinical profile + 17 clinical extension；另有 7 Basic profile + 53 欄位 extension 不在本封包 70+17 範圍（日後另跑）。
- 歷史 62/62（2026-10-24 Lane-I）與 `infra/ig-packages/README.md`「尚未跑 profile 驗證」出入＝park 為 minor 殘留待查，本輪不追、不複用為 fresh（封包 D-D）。
