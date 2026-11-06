# SPEC — 行動化 × 極簡 UI × 每機構 App × NFC 識別 × 智慧場域（提升計畫）

> 狀態：`🔒 已凍結（低風險範圍 T1–T4、T6）／高風險 T5/T7/T8/T9/T10 blocked（§16 gate，逐片補附錄 A/B/C-high 再施工）`。
> 凍結依據：Codex 三輪複審第三輪「有條件通過（低風險可凍結）」＋Wilson 2026-11-06 拍板「立刻做、高風險逐片補契約」。
> 版本：v1.0-frozen-lowrisk　更新：2026-11-06（台北）　作者：ltcs-ng 控制中樞
> 用途：**dev-loop 自動化開發之單一來源**；施工仍受 intent/manifest/單寫者/紅線治理。
> 併入：Wilson 2026-11-06 裁示；Codex 第一輪三必補、第二輪契約化要求；NFC 貼紙產業研究；悠遊卡/NTAG 選型實證更正。

---

## 0. 一句話目標
第一線用**手機／床邊平板／工作車平板**「**碰一下 → 自動帶出人/地/時/事 → 只補結果**」，快速操作、查詢、輸入、掃描；介面 iPhone 式極簡；由**營運總部**設定、每機構產出**自有品牌、部署於機構地端**的安裝；總部僅能**出站式最小化查詢＋受治理溯源**。對齊北極星「一次輸入、自動跑完後續」。

## 1. 北極星與紅線
- 對齊：好用/便利/真實服務；床邊省力；NFC 一碰消滅「選人/選床/選時間」重複輸入。
- 紅線：禁純硬體堆砌 IoT（NFC 僅識別便利、周邊僅 contract-only）；禁個資外洩/跨租戶越權；藥袋/處方箋原圖不得上雲。

### 1.1 Wilson 2026-11-06 裁示（併入）
iOS+Android 都要 NFC（走 Capacitor）；總部設定每租戶；每機構獨立安裝部署地端、總部可管理/查詢/**溯源（警政合法調閱）**；NFC 綁定、悠遊卡可用（前提見 §4）；QR 可選前/後鏡頭；資產管理納入；智慧家電接入預留不建；工作車接口補上；凍結前複審。

## 2. 範圍 / 非目標
**In-scope（本波可施工）**：§8 UI 極簡＋圖標、§4/§13 QR、§11 總部控制台＋每租戶品牌、§4 NFC 身分（低/高風險分層）、§5 控制平面↔地端契約、§6 認證授權、§9 資產管理、§10 工作站/工作車接口（contract-only）、§7 警政唯讀溯源。
**Non-Goals**：不為每機構另寫 App（一套碼）；**離線/地端同步/衝突一律引用 `SPEC-offline-edge-node`，本案不另承諾**；不碰金流/申報/官方碼表；§12 智慧家電實體接入不建。

## 3. 平台能力事實表（狀態：verified/partial/blocked）
| 能力 | Android | iOS | 狀態 |
|---|---|---|---|
| PWA Web NFC 讀 NDEF | ✅ Chrome89+ | ❌ WebKit 無 | verified |
| Capacitor 讀我方 NTAG(NDEF) | ✅ | ✅ Core NFC(entitlement) | partial→待真機矩陣 |
| Capacitor 讀/驗 NTAG424 DNA(動態 SUN/CMAC) | ✅ | ✅(Core NFC tag session) | partial→待真機矩陣 |
| 讀悠遊卡 UID(MIFARE Classic) | ✅(UID sector0/block0) | 🟡 Core NFC 取 UID、資料區塊受限 | partial→待真機 |
| PWA Web NFC 讀悠遊卡 UID | ❌(僅 NDEF) | ❌ | verified(不可行) |
| BarcodeDetector 掃 QR | 🟡 limited、需 HTTPS | 需原生/第三方 | partial |
| iOS 背景讀 NFC | — | 🟡 僅 URI、需解鎖 | partial(非關鍵路徑) |

來源：Apple Core NFC、Android NFC、Capacitor、MDN、NXP datasheet。

## 4. NFC 身分模型（契約級；關閉 Codex Critical#2、Major 1）

### 4.1 兩層載具（明確分層，杜絕「裸 UID 放行」）
| 層級 | 載具 | 用途 | 驗證方式 |
|---|---|---|---|
| **低風險識別** | NTAG213（NDEF，便宜）／悠遊卡 UID | 快速帶出 context（開對應住民表單、巡檢點、資產盤點） | opaque ID 查表；**僅識別、非授權**；任何寫入/高風險動作須再疊 §6 操作員登入 |
| **高風險認證** | **NTAG 424 DNA**（動態 SUN+CMAC）／安全晶片 | 在場證明防偽、給藥/約束/計費綁定、員工識別 | 後端 **challenge-response**：每碰產生一次性密文，後端以金鑰驗 CMAC＋nonce＋TTL |

> NTAG213 **不得**承擔高風險認證（靜態標籤無動態密碼能力）；高風險一律 NTAG 424 DNA 或安全晶片。

### 4.2 悠遊卡（實證更正，前提明確）
- 可用：一代悠遊卡＝MIFARE Classic，UID 公開可讀，台灣門禁廣泛使用 → **列低風險識別載具**。
- 前提：①走 **App(Capacitor)/專用讀卡機**，不走瀏覽器 PWA ②僅低風險識別、不作授權憑證 ③真機矩陣（卡型×平台）過關才升為正式驗收範圍，否則標 `研究項`。**一卡通**證據不足，先列研究項。

### 4.3 NFC 密碼與綁定契約
- **標籤內容**：只放不可逆 opaque ID 或 `https://<租戶域>/t/{id}`；**個資全留伺服器**。
- **高風險 challenge-response**：NTAG424 每碰輸出 `{uid, readCtr, cmac}`；後端驗 `cmac=CMAC(key_tenant, uid||readCtr||nonce)`、檢 `readCtr` 單調遞增（防重播）、`nonce` TTL ≤60s、金鑰以租戶 KMS 保管、可輪替/撤銷。
- **錯誤碼（deny）**：`NFC_INVALID_CMAC`、`NFC_REPLAY_COUNTER`、`NFC_NONCE_EXPIRED`、`NFC_TAG_REVOKED`、`NFC_CROSS_TENANT`、`NFC_OPERATOR_UNAUTH`。
- **綁定狀態機**：`issued → bound → suspended → revoked → reissued`；重複綁定偵測（一 ID 同時綁兩對象 → `NFC_DUP_BIND` 拒絕）；全程 `AuditEvent`。
- **雙平台 adapter contract**：`NfcAdapter { scan(): TagEvent; read(id): Ndef; bind(id,subject): Result; revoke(id): Result; error: NfcError }`；iOS(Core NFC)/Android(NFC) 各自實作、**行為 parity 測試**（同輸入同結果碼）。
- **QR**：簽章＋期限＋撤銷（JWS，含 `tenant/exp/jti`），非裸 ID；掃描 `facingMode` 可設前/後、使用者可切換、**不保證每機完全遵守**→附原生 fallback。

## 5. 控制平面↔地端安全契約（契約級；關閉 Codex Critical#1）
- **資料流向**：地端**主動出站同步**；總部**僅授權 API 查最小化資料**；**遠端操作預設 deny**（命令白名單為空，任何未列即拒）。
- **主體×動作×scope 矩陣**（節錄，完整見附錄 A）：

| 主體 | 可做 | scope | 禁止 |
|---|---|---|---|
| 地端節點 | 出站同步、上報健康 | 本租戶 | 接受入站命令（預設）|
| 總部維運 | 讀健康/版本、下發設定(白名單) | 跨租戶僅中繼 | 讀個案臨床資料 |
| 法遵/調閱窗口 | 唯讀溯源查詢（§7）| 指定租戶+案號 | 寫入/操作/匯出未授權欄位 |
| 服務帳號 | 指定 API | 最小 | 互動登入 |

- **裝置信任**：地端節點與裝置以 **mTLS** 註冊（CSR→簽發→綁 deviceId/tenant）；支援**輪替/撤銷**；撤銷後連線 `DEVICE_REVOKED` 拒絕。
- **Token**：短期存取 token（≤15m）+ refresh（可撤銷）；**離線 token** 僅限地端本地讀寫、TTL≤8h、連線後須續簽、逾期 fail-closed。
- **失聯行為**：地端離線仍可本地作業（引用 edge-node），但**對總部一切為 pull-only**；失聯>閾值告警，不得自動放寬權限。
- **逐項拒絕碼**：`CTRL_REMOTE_OP_DENY`、`CTRL_SCOPE_EXCEEDED`、`CTRL_MTLS_FAIL`、`CTRL_TOKEN_REVOKED`、`CTRL_TENANT_CROSS`。

## 6. 認證授權矩陣（契約級；關閉 Codex Major 11）
- **五類主體**：人（照服員/護理/藥師/管理/法遵）、裝置（平板/讀卡機/工作車）、租戶、地端節點、控制平面。
- **模型**：SMART on FHIR / OIDC 登入；RBAC＋ABAC（role×resource×action×tenant）；MFA（管理/法遵/break-glass 強制）。
- **資源×動作範例**（完整見附錄 B）：`Patient.read`/`MedicationAdministration.write`/`AuditEvent.read`… 各綁 role+tenant scope；跨租戶一律 deny。
- **break-glass**：緊急存取須理由+雙人或主管核准、全程高亮稽核、事後審查；未核准即用 → `BREAKGLASS_UNAPPROVED`。
- **離線 token 語義**：見 §5；撤銷後本地快取 token 於下次連線即失效，敏感動作離線預設降級為唯讀。
- **deny cases（必測）**：未登入、跨租戶、scope 越界、token 撤銷、break-glass 未核准、離線逾期。

## 7. 警政唯讀溯源（保留功能＋治理；Wilson 2026-11-06）
- **能力**：總部對地端的**唯讀溯源查詢**（照護紀錄、在場證明、事件軌跡、定位），供主管機關/警政合法調閱。
- **治理（非後門）**：①僅法遵/調閱窗口角色②**查詢本身留 AuditEvent**（who/when/what/purpose/法律依據/案號）③**雙稽核＝查詢動作與被查資料各留一份，地端與中央各存**④須正式調閱依據（令狀/法定程序），自稱身分 `TRACE_NO_WARRANT` 拒絕⑤最小化回傳欄位（白名單）⑥可事後稽核、可撤銷。
- **與遠端操作分離**：溯源僅唯讀查詢；操作仍 §5 預設 deny。
- **AuditEvent schema（溯源）**：`{actor, role, tenant, caseNo, legalBasis, queriedResourceTypes[], fieldWhitelist[], ts, resultCount, outcome}`。

## 8. UI 極簡 × 圖標
- 底部 Tab 4–5；個案 Hub 高頻 6 磚＋「更多」（角色/子系統過濾）；通用「紀錄」畫面取代 ~20 重複頁；5 看板合一。
- 圖標：單一「功能→圖標」map（Lucide/Phosphor）；**不得取代必要文字**（WCAG/色盲/讀屏/觸控≥44px/高對比）。
- 驗收：以**任務步驟數/完成時間/錯誤率/離線成功率**衡量（非只頁面數）。

## 9. 資產/設備管理（FHIR profile 級；關閉 Codex Major 4）
- **FHIR `Device`**：`identifier(opaque tag id)`、`Device.meta.security(tenant)`、`status(active/inactive/entered-in-error)`、`location(Location ref)`、`owner(Organization)`、`type`、`udiCarrier?`、`note`。
- **生命週期事件映射**：報修→`ServiceRequest`；保養工單→`Task`；保養執行→`Procedure`/`Observation(maintenance)`；借還→`Device` location/狀態＋`Provenance`；報廢→`status=inactive`＋`Provenance`。
- **流程**：建檔碰讀綁定→日常碰讀（盤點/借還/報修/保養）→自動產保養/盤點報表。
- **驗收**：碰設備帶出正確 Device＋保養狀態；跨租戶 `Device` 不可見(`ASSET_CROSS_TENANT`)；狀態機與 §4.3 一致。

## 10. 行動工作站（工作車）接口（contract-only；收緊 Codex Major 5）
- 工作車＝**市售推車＋平板＋可選周邊**，**不自製硬體**。軟體沿用同一 App。
- **`PeripheralAdapter`（contract-only）**：定義介面與資料契約（NFC 讀卡機/掃描器/標籤印表機/量測儀→FHIR `Observation`/`Device`）；**本波僅 mock**；**禁實體 connector、driver、command executor、背景輪詢**；所有 action **default-deny**；任何實體接入**另立規格＋Wilson 拍板**。
- 離線：平板離線暫存補傳（引用 edge-node）。

## 11. 總部控制台 × 每機構品牌安裝
- 總部設定租戶（資料/品牌/功能開關/NFC 政策）→ 產出 ①PWA（動態 manifest 各自 name/icon/theme＋租戶子網域，**manifest 僅展示層**）②Capacitor 安裝包（需 NFC 時）。
- **安全隔離在 API/DB/地端執行**，非靠 manifest；service worker scope/快取失效/租戶切換規則明定；跨租戶 `TENANT_CROSS` 拒絕。

## 12. 智慧家電/設備接入（延伸，contract-only，預留不建；收緊 Codex Major 5）
- **本波不實作**；`DeviceActionAdapter` **僅定義介面與資料契約**；**禁可執行 command path、禁實體 connector、禁預設允許 action（default-deny）**；對應 FHIR `Device/DeviceMetric/Observation`；實作前另案＋Wilson 拍板。守「禁純硬體堆砌 IoT」。

## 13. QR 掃碼
- `BarcodeDetector`(Android)/原生外掛(iOS)；前/後鏡頭 `facingMode` 可設、可切換、附原生 fallback；優先序 QR/條碼>OCR。

## 14. 分期路線圖（低風險先行；高風險 gate 住）
P1 PWA 殼＋UI＋圖標(低)→P2 QR(低)→P3 總部控制台＋租戶品牌(中,依§11隔離)→P4 Capacitor＋NFC adapter 介面(中)→P5 NFC 安全綁定＋狀態機(高,依§4.3/§6)→P6 地端出站同步(高,依 edge-node 完成條件)→P7 資產(中,依 P5)→P8 工作車接口 mock(中)→P9 警政溯源(高,依§6/§7)。悠遊卡 UID、智慧家電＝延伸待真機/另案。

## 15. 實作就緒 — T1–T10 垂直切片（契約級驗收；關閉 Codex Major 2/3、13）
> 每片：目標／相依／allow／deny／dependency／（高風險加 mutation）／fixture＋命令＋預期＋通過門檻。詳表見附錄 C。摘要：

| 票 | 目標 | 相依 | 關鍵 deny（可執行測試）| 門檻 |
|---|---|---|---|---|
| T1 | PWA 殼＋**UI 降級離線殼**(不含資料寫入/同步) | — | 無 SW 正常降級；離線寫入被擋並提示 | 可安裝、Lighthouse PWA pass |
| T2 | 底部 Tab＋個案 6 磚＋通用紀錄頁 | — | 無權磚不顯示、直接打 URL 403 | 核心任務步驟↓ |
| T3 | 圖標 map＋文字替代 | T2 | 缺圖標不阻斷；讀屏有 label | WCAG AA |
| T4 | QR＋前/後鏡頭 | — | 權限拒絕/低光 fallback；非白名單格式拒 | 雙鏡頭切換 OK |
| T5 | 租戶品牌 manifest＋API 隔離 | §11 | 跨租戶查詢/綁定/解析/寫入/manifest 污染全 403 | 0 跨租戶洩漏 |
| T6 | NFC adapter 介面(mock) | §4.3 | 各 NfcError 碼可觸發；parity 測試 | iOS/Android 同碼 |
| T7 | NFC 安全綁定＋狀態機＋AuditEvent | **T6**→(非 T8 之前) | invalid CMAC/replay counter/nonce 過期/未登入操作員/跨租戶/撤銷後/重複綁定 全拒；AuditEvent 不可竄改(mutation) | 全 deny 綠、審計完整 |
| T8 | 資產 `Device` 綁定＋盤點/保養報表 | **T7** | 跨租戶設備不可見；無效狀態轉移拒 | 報表自動化 |
| T9 | 地端出站同步 | **edge-node 契約完成條件** | mTLS 失效/token 撤銷/非白名單命令/ETag-412 衝突/同步重送/節點冒用 全拒 | pull-only、fail-closed |
| T10 | 警政唯讀溯源＋雙稽核 | **§6、§7** | 無令狀/自稱身分/跨租戶/越界欄位/撤銷後查詢 全拒；查詢本身留稽核 | 雙稽核可驗 |

## 16. 停止條件
- 碰金流/官方碼表/藥袋上雲→停回 Wilson。
- §4.3/§5/§6 契約未過第三輪複審前，T5/T7/T9/T10 **不得施工**（低風險 T1-T4/T6 mock 可先行）。
- iOS entitlement/上架受阻→先 Android、iOS 待辦。

## 17. 凍結與 dev-loop 交付
- 凍結前：第三輪異質複審「通過可凍結」＋Wilson 拍板＋本規格與 `SPEC-offline-edge-node` 以版本/hash 提交＋一次可重播凍結前驗收（T1-T4 綠）。
- dev-loop：每切片凍結 intent、單寫者、每輪加任務綁定測試、模組驗收＋整合兩閘異質審查；高風險切片跨界前集中加審；紅線一律停回 Wilson。

---
## 附錄（契約展開，供 dev-loop 直取）
- **附錄 A｜控制平面命令/查詢白名單**：逐條列 allowed API、scope、拒絕碼（待 v0.5.1 展開逐條；本版定框架與預設 deny）。
- **附錄 B｜RBAC/ABAC 角色×資源×動作矩陣**：逐資源列（Patient/Observation/MedicationAdministration/Device/AuditEvent/Provenance/Consent…）×角色×tenant scope。
- **附錄 C-low｜低風險切片可重播驗收（T1–T4、T6；Codex 第三輪有條件通過之凍結前必補）**

| 片 | fixture | 命令 | 預期(allow) | deny（拒絕碼/行為）| 門檻 |
|---|---|---|---|---|---|
| T1 | prod build 經 HTTPS 提供 | Lighthouse PWA audit＋離線載入測試 | 可安裝、SW 註冊、離線殼渲染 | 離線嘗試寫入→`OFFLINE_WRITE_DENIED` 提示且不送出 | Lighthouse PWA pass；無 SW 時降級不崩 |
| T2 | 三角色 session（照服/護理/管理）| route guard＋render 測試 | 各角色只見授權磚、底部 4–5 Tab | 無權角色直打 `/org-roles`→403/redirect | 核心任務（記一筆生命徵象）步驟≤基準 |
| T3 | icon map＋一頁清單 | axe a11y＋讀屏 label 測試 | 每項有 aria-label、缺圖標有文字 fallback | 缺 label→a11y fail（阻擋合併）| WCAG AA、對比≥4.5、觸控≥44px |
| T4 | mock 前/後鏡頭串流＋valid/invalid QR | facingMode 切換＋decode 測試 | 前後可切、valid QR 解析 | 相機權限拒→fallback 提示；非白名單格式→`QR_FORMAT_REJECTED` | 雙鏡頭 decode OK |
| T6 | 固定 `NfcAdapter` I/O schema＋全 `NfcError` 碼＋iOS/Android mock | parity 測試（同輸入→同碼）＋各 error 觸發 | scan/read/bind/revoke 回固定結構 | 每個 `NFC_*` 碼可被斷言觸發 | iOS/Android 結果碼一致；**明標 mock、不代表真機 NFC 安全完成** |

- **附錄 A｜控制平面 API 白名單**、**附錄 B｜RBAC/ABAC 逐資源矩陣**、**附錄 C-high｜T5/T7/T8/T9/T10 可重播驗收＋FHIR StructureDefinition**：**各高風險切片施工前補齊**（§16 gate：缺 fixture/命令/拒絕碼/依賴證據即 `blocked`，不得施工；T8 依 T7）。
> 本版：低風險（T1–T4、T6）**契約＋可重播 fixture 齊備＝可凍結進 dev-loop**；高風險維持 blocked，逐片補 A/B/C-high 再開工。

---
（契約級 v0.5，待第三輪複審；未凍結、未施工。凍結後方進 dev-loop。）
