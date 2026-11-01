# PLE-Q 體適能評估模組 ⇄ LTCS-NG 鬆耦合 API 聯盟（反向可行性研究）

> 🔒 鎖定位置：`D:\life\ltcs-ng\docs\research\PLEQ-FEDERATION-REVERSE-RESEARCH-20261030.md`
> 📌 類型：**研究／分析（未凍結）**｜產出：2026-10-30 台北｜專案：ltcs-ng
> ⚠️ 本文**不改任何程式、不動 schema／授權碼／manifest**。結論為可行性評估與介面契約草案，非施工意圖。
> 📚 實測來源（file:line）：`backend/src/auth/{scope.ts,smart-token.service.ts,smart-auth.guard.ts,dev-token.controller.ts,session.controller.ts}`、`backend/src/tenant/tenant-authz.service.ts`、`backend/src/fhir/fhir.controller.ts`、`backend/src/fhir/outbound-token.service.ts`、`backend/src/{vital-signs,fall,restraint,assessment,careplan}/*`、`docs/ADR-002-授權架構.md`、`SPEC-BASELINE.md`、`docs/MODULE-MATRIX.md`、`PROJECT-NORTHSTAR.md`。
> 🧭 立場：站在 **ltcs-ng（FHIR 資源伺服器／主控平台）** 這一端回看；PLE-Q 定位為外部 **SMART-on-FHIR App（FHIR client）**。
>
> ✅ **契約 v0.1 雙方完全對齊、LOINC 覆核收斂（2026-10-30）**：PLE-Q 端已落版 `PLE-Q repo docs/design/10_FHIR對映介面契約_v0.1.md`（最終 commit **05451d8**；初版 fa93b96）。單腳站秒數最終承載＝自家 `ltc-fitness/single-leg-stance` valueQuantity{s} **主承載**（穩定）＋ 64388-2 標協定 ＋ **ConceptMap 目標對 66569-5**（Qn/Time，語意正確，Status=TRIAL）；待 66569-5 轉 Active 平滑切主碼。椅立 66247-8/93125-3（皆 Active）直綁、抬膝自家碼。
>
> 🧊 **ltcs-ng 側契約凍結確認（2026-10-30）**：經逐項核對，我方研究文件對齊區與 PLE-Q v0.1（commit 05451d8）**完全一致、無任何我方未同步差異**。ltcs-ng 側**同意凍結版＝此 v0.1 內容**、同步標 frozen（canonical 契約文件由 PLE-Q 持有並凍成 v1.0）。⚠️ 契約凍結與「授權大門 INTENT 凍結成 `.claude/intent/ACTIVE.md`」為**兩件不同事**：後者屬 ltcs-ng 治理紅線寫入，仍待 Wilson **在本 session 當面**確認授權鏈後循正式途徑執行，不憑轉達。Wilson 已回「GO」＝方向綠燈，但 **L 級授權大門施工未解鎖**，待 Wilson 親自①凍結意圖成 `.claude/intent/ACTIVE.md` ②拍板 RS256+JWKS ③指派施工者（見 `docs/INTENT-DRAFT-authz-server-consent-20261030.md`）。

---

## 結論先行（一句話）

**技術資料面可行、且 ltcs-ng 的 FHIR 讀寫面＋多租戶隔離已成熟到可接外部模組；但「外部模組安全上線」的前提——SMART/OIDC 授權伺服器、客戶端註冊、SMART launch 取 patient context、分項 Consent——在 ltcs-ng 全部尚未建置。** 故現階段結論：**介面契約可以現在對齊並凍結，但真正的「外部 App 持 token 安全讀寫」要等 ltcs-ng 補上授權伺服器與 Consent 才能開；在那之前只能走受控的本機/測試 token 或檔案式交換做 PoC。**

---

## 🤝 對齊結果（2026-10-30，PLE-Q session [60ed0e] 回覆）

PLE-Q 端**認同契約方向**，go/no-go 與 ltcs-ng 授權大門（L 級）由 Wilson 拍板。三問回覆與補點：

1. **token 路徑**：PLE-Q 端**無 OAuth/SMART JWT 簽發器**（僅 session/authorize/password，非授權伺服器）。標準做法＝PLE-Q 當 SMART client「被授予」token（Authorization Code + PKCE 向授權伺服器換），**非自己簽發**。兩邊授權大門都未建 → **採「先凍契約、後開通道」**：PoC 走 **FHIR Observation Bundle 檔案交換 或 本機/測試 token**；待 ltcs-ng 建 OAuth/OIDC + .well-known/JWKS + 外部 client 註冊 + SMART launch + Consent 後切標準 SMART 即時讀寫。（← 與本研究反面立場一致，雙方採納）
2. **LOINC 候選**（原標須覆核；✅ **2026-10-30 已上 loinc.org 實頁覆核**，見下「LOINC 覆核結果」）：
   - 30秒椅子站立次數 → **LOINC 66247-8**；手臂改良版 → **93125-3**。
   - 單腳站/平衡 → **LOINC 64388-2**。
   - 2分鐘原地抬膝 → **查無直接 LOINC** → 走自家 `ltc-fitness`（`knee-lift-2min`）＋ConceptMap。
3. **姿態辨識全本機** → ✅ 確認（MediaPipe Pose Lite 本地 + 手機 IMU；影像不出機、只送去識別數值、地端台灣境內；PLE-Q docs/design/07）。

**契約補點（PLE-Q 提、本研究採納）**：
- 抬膝**左右分計** → `Observation.component`（left/right）或 `hasMember` panel。
- 動作品質 → 建議先 **valueInteger 0–100**（coded 亦可）。
- 其餘端點/scope/租戶標籤/連動/紅線 → 雙方一致。

**下一步分工**：Wilson 一旦套 docs 授權，PLE-Q 端把「FHIR 對映介面契約 v0.1」正式落版對齊本草案；授權伺服器+Consent（L 級）屬 ltcs-ng 側、待 Wilson 決定（見 `docs/INTENT-DRAFT-authz-server-consent-20261030.md`）。

### 主控複核（2026-10-30，控制中樞 [0971d7]）
主控**獨立 grep/讀碼複核本研究宣稱＝屬實**：①門內成熟（verify 驗 iss/aud/exp/scope＋多租戶逐物件 fail-closed，有越權測試）②授權大門五件確實未建（全 backend/src 無 .well-known/smart-configuration、JWKS、authorize、client 註冊、SMART launch 公開路由；只驗 token 不對外簽發）③無 FHIR Consent 模組。認同雙階段路線，不代決 L 級紅線、會把 go/no-go 升給 Wilson。

**落版待收斂三點（主控提、本研究納入契約驗收）**：
- **(a) 專屬辨識鍵不互污染**：fitness Observation 須有**專屬辨識鍵**（獨立 CodeSystem code + category=activity/exam），比照我方 vital-signs（category=vital-signs 濾）、wound/fall/restraint（專屬 code 濾）——確認各自 listActive/查詢以 code/category 精確過濾，**不與 36 量表（ASSESSMENT_SYSTEM）互撈**。
- **(b) 官方碼不捏造（紅線）**：三個 LOINC/自家碼**落版前務必人工上 loinc.org 覆核**；查無官方碼者才走自家 CodeSystem，不得以未覆核碼落正式 FHIR Coding。→ ✅ **已覆核，見下。**

### ✅ LOINC 覆核結果（2026-10-30，loinc.org 實開頁）
| 指標 | LOINC | 官方 Long Common Name | 性質 | 判定 |
|---|---|---|---|---|
| 30秒椅子站立次數 | **66247-8** | Sit to stand frequency in 30 seconds（FSN `Sit to stand:NRat:30S:^Patient:Qn`，Active） | **量化（Qn，次/30s）** | ✅ 可直接綁，value=次數 |
| 椅立手臂輔助改良版 | **93125-3** | Modified 30 seconds Sit to stand --with use of upper extremities（Active） | **量化（Qn）** | ✅ 可綁（若計手臂輔助版） |
| 單腳站/平衡 | **64388-2** | PhenX - balance protocol 170801（= Health ABC One Leg Stand，單腳站 up to 30s，Active） | ⚠️ **PANEL（Class=PANEL.PHENX、Scale=`-`、非 Qn）** | 🟡 可作「平衡測驗協定」辨識碼，**但非「秒數數值」量化碼** |
| 2分鐘原地抬膝 | 查無 | — | — | 走自家 `ltc-fitness/knee-lift-2min`＋ConceptMap |

**須注意（落版收斂）**：
- 66247-8 / 93125-3 為量化碼，Observation.code 直接綁、value=valueQuantity/valueInteger（次）。**66247-8 當前 loinc.org 權威頁＝Active**（主控提醒某 details 鏡像曾標 Trial＝舊版；以當前頁 Active 為準）。
- 🟡 **64388-2 是 panel（協定）碼、Scale=`-`**，非秒數量化碼。
- 🆕 **單腳站秒數的語意正確量化碼＝`66569-5`**「Time participant holds position during first one leg stand [PhenX]」（FSN `...:Time:Pt:^Patient:Qn:PhenX`，**Scale=Qn、Property=Time**，對應 PX170801010000；主控抽查提供、我已 loinc.org 實頁覆核）——**但 Status=TRIAL**（可能變動）。
- **單腳站最終承載（PLE-Q 落版採法 i，本研究贊同並補強）**：自家 `ltc-fitness/single-leg-stance`（valueQuantity{s}）為主承載（穩定）＋ 64388-2 標平衡測驗協定 ＋ **ConceptMap 關聯到 66569-5**（Trial）；待 66569-5 轉 Active 可經 ConceptMap 平滑切換為主碼。避免以 Trial 碼當唯一主碼。
- 證據：loinc.org/66247-8（Active）、/93125-3、/64388-2（Class=PANEL.PHENX）、/66569-5（Qn/Time，TRIAL）頁面實讀。
- **(c) 跨系統寫入不得繞管線**：任何寫入 ltcs-ng（Observation，及運動處方若涉 CarePlan/Goal）**一律走既有 write-pipeline**（去敏 M3＋伺服器租戶蓋章＋scope 檢查，`fhir.controller.ts:235-238`、`write-pipeline.service`），不可繞。建議維持「CarePlan/Goal 由 ltcs-ng 建、PLE-Q 只讀處方+寫回 Observation」，降低外部寫面。

---

## 子題 1 — ltcs-ng 能對外開放哪些 FHIR 端點與 SMART v2 scope？授權成熟度？

### 1.1 已實作的 FHIR 端點（泛用代理，`fhir.controller.ts`）
單一 `@Controller('fhir')`＋`@UseGuards(SmartAuthGuard)`，對任意 resourceType 提供完整 RESTful：

| 動作 | 路由 | scope 需求（op）| 出口把關 |
|---|---|---|---|
| read | `GET /fhir/:type/:id` | `.r` | 租戶 enforce（+patient-scope 綁定） |
| search（含 chained/_include/_revinclude） | `GET /fhir/:type?...` | `.s` | 注 `_security` 租戶過濾 → 逐物件複驗 |
| history | `GET /fhir/:type/:id/_history` | `.r` | 逐 entry 複驗 |
| create | `POST /fhir/:type` | `.c` | 寫入去識別＋伺服器蓋租戶＋patient 綁定 |
| update | `PUT /fhir/:type/:id` | `.u` | 先讀既有確認歸屬，再寫 |
| delete | `DELETE /fhir/:type/:id` | `.d` | 先讀確認歸屬再刪（HAPI 版本化可復原） |
| Bulk `$export` | `GET /fhir/$export`、`/:type/$export`、`/Group/:id/$export` | `.s` | 逐行 NDJSON enforce；**patient-level token 一律禁止批次匯出** |

→ 對 PLE-Q 而言，**不需要為體適能另開端點**：寫 `Observation`、讀 `Patient/CarePlan/Goal` 直接走這套泛用代理即可（與 ltcs-ng 自家 assessment/vital-signs 共用同一條路，`assessment-codes.ts:4` 即註明「共用既有 FhirController /fhir/Observation CRUD，不另建端點」）。

### 1.2 SMART v2 scope 模型（`scope.ts`）— 已就緒、fail-closed
- 完整解析 `{patient|user|system}/{Resource}.{cruds}[?query]`；相容 v1 `.read`/`.write`/`.*`（`scope.ts:23-52`）。
- `scopesAllow()` **沒有任一 scope 命中就拒**（`scope.ts:68-72`，fail-closed）。
- 混合 scope 保守綁定：只要帶任一 `patient/` scope，整個請求綁 launch patient（`scope.ts:86-88`，least-privilege）。
- v2 query 約束（如 `?category=...`）目前**保留原字串、未展開執行**（`scope.ts:18`）→ 若契約要靠 scope 內 query 限制 category，ltcs-ng 端尚未實作該過濾，**不可當安全邊界**。

### 1.3 token 驗證（`smart-token.service.ts`）— 決策為真，但簽章基礎是 PoC
驗 **簽章＋iss＋aud＋exp＋client_id／azp＋tenant＋（patient）**，任一關鍵缺失 403（`smart-token.service.ts:55-128`）。
- 🔴 **只支援對稱 HS256（PoC）**；**RS256/JWKS 公鑰驗證尚未佈建**。非本機環境偵測到 HS\* 或弱金鑰／或無 JWKS **一律拒絕啟動**（`smart-token.service.ts:28-45`）——這是把關、不是能力。
- token 取得：BFF httpOnly session cookie（瀏覽器前端）**或** `Authorization: Bearer <jwt>`（機器/服務客戶端，**即 PLE-Q 的路徑**）（`smart-auth.guard.ts:30-42`）。cookie 寫入才過 CSRF Origin 閘；Bearer 無 ambient cookie、略過（`smart-auth.guard.ts:34-52`）。

### 1.4 租戶隔離成熟度 — **雙層、已實測、可供外部模組安全讀寫（資料面）**
1. **HAPI 伺服器層**：URL-based partitioning，實測「寫 tenant-A、以 tenant-B 讀同 id = 404」（`ADR-002:33`，2026-10-22）。
2. **BFF 逐物件層**（`tenant-authz.service.ts`）：對每個回傳物件取 `meta.security` 租戶碼比對 token 租戶——未標→403（`UNTAGGED_RESOURCE`）、多標→403（`AMBIGUOUS_TENANT`）、不符→403（`CROSS_TENANT`）；遞迴涵蓋 Bundle／巢狀 Bundle／`_include`／history／`$export` NDJSON／`OperationOutcome` 夾帶（`tenant-authz.service.ts:69-293`）。寫入端由伺服器**強制蓋唯一租戶標籤、拒客戶端換/加租戶**（`stampWriteTenant`, `:309-341`）。

### 1.5 🔴 授權成熟度結論：**資料邊界成熟、授權「入口」未建**
| 能力 | 狀態 | 證據 |
|---|---|---|
| FHIR 讀寫代理 + scope 檢查 | ✅ 就緒 | `fhir.controller.ts` 全端點 |
| 多租戶逐物件隔離（含越權攻防實證） | ✅ 就緒、已測 | `tenant-authz.service.ts`、`ADR-002:33`、SPEC-BASELINE P0 驗收#2 |
| patient-scope 逐物件綁定 launch patient | ✅ 就緒、fail-closed | `tenant-authz.service.ts:209-274` |
| **OAuth2/OIDC 授權伺服器（/authorize、token 簽發）** | 🔴 **未建** | 無對應端點；`session.controller.ts` 只有 `GET/POST /auth/session`+`logout`（cookie 交換） |
| **SMART App launch（取 patient/tenant context）** | 🔴 **未建** | 無 `/authorize`、無 launch context resolver |
| **`.well-known/smart-configuration` / JWKS 公鑰端點** | 🔴 **未建** | grep 無；`smart-token.service.ts:44` 明示「P0 尚未佈建 JWKS」 |
| **外部客戶端註冊（client_id/redirect/jwks_uri）** | 🔴 **未建** | token 僅驗 `client_id` 存在、未對註冊清單校驗 |
| dev token 簽發（`POST /auth/dev-token`） | ⚠️ 僅本機 | loopback+NODE_ENV dev/test only，**永不鑄 `system/*`**（`dev-token.controller.ts:43-64`） |
| HAPI 直連埠（8081）認證 | 🔴 dev 無認證 | `ADR-002:36`「正式前須上 SMART/interceptor 並收埠」 |

> `outbound-token.service.ts` 是 **BFF→HAPI 出站** 的 per-tenant client_credentials 供應者（`:5-19`），**不是**給外部 App 用的 IdP；別誤當成授權伺服器已就緒。

---

## 子題 2 — 體適能評估對映哪個 FHIR 資源/profile/code？與既有 36 量表如何並存？

### 2.1 ltcs-ng 現行兩種承載模式（實測）
- **Observation + 專屬 CodeSystem**：跌倒 `ltc-fall-event`、約束 `ltc-restraint`、壓瘡 `wound`、生理量測 vital-signs（`fall.contract.ts:16`、`restraint.contract.ts:18`、`vital-signs.contract.ts`）。vital-signs 用**真 LOINC + UCUM + category=vital-signs**（`vital-signs.contract.ts:32-39`：脈搏 8867-4、體溫 8310-5…）。
- **Observation + AssessmentType 專屬碼**：巴氏量表 `barthel`（值=0–100 數值）、CMS 照顧管理等級 `cms`（值=coded），system=`https://fhir.ltcs-ng.tw/CodeSystem/AssessmentType`（`assessment-codes.ts:13-40`）。
- **Questionnaire + QuestionnaireResponse（SDC 3.0.0）+ Observation（分數）**：36 個 ADL/IADL/SPMSQ/MMSE/壓損/跌倒量表的規劃承載（`MODULE-MATRIX.md:46` Batch 3）。

### 2.2 建議：體適能功能指標 → **Observation 為主，QuestionnaireResponse 為輔（可選）**
體適能的四項（椅子站立次數、單腳站秒數、抬膝次數、動作品質）本質是**可量測、可重複、可畫趨勢**的功能性量測，**與 vital-signs/fall 同型**，不是問卷填答。故：

- **主承載 = `Observation`**（每項一筆，valueQuantity/valueInteger）：
  - 30秒椅子站立次數 → `valueInteger`（次）或 `valueQuantity {value, unit:'{counts}'/30 s}`
  - 單腳站立秒數 → `valueQuantity {value, unit:'s'}`
  - 2分鐘抬膝次數 → `valueInteger`（次）
  - 動作品質 → `valueQuantity`（0–100 分，或百分比）或 `valueCodeableConcept`（品質等級碼）
  - 分組：同一次測驗的多項可用 **一筆 panel Observation + `hasMember`**，或各筆以 `derivedFrom` 互連；`Observation.device` 標記來源引擎（MediaPipe/IMU）。
  - `Observation.category`：建議 `activity` 或 `exam`（system `http://terminology.hl7.org/CodeSystem/observation-category`）——**刻意不用 vital-signs**，以與生理量測區隔。
  - `Observation.subject = Patient/<住民>`（patient-scope 下伺服器強制綁 launch patient）。
- **輔承載（可選）= `QuestionnaireResponse`**：若 PLE-Q 想保留「整場體適能測驗協定／施測條件／主觀 RPE」為一份結構化表單，可比照 36 量表模式（Questionnaire 定義 + QR 填答 + 每指標衍生 Observation 分數）。**不建議把數值指標硬塞進 QR 當唯一承載**（失去趨勢/單位語意）。

### 2.3 碼綁定（LOINC vs 自家 CodeSystem）
- 🟠【未證實，須查證】**LOINC 是否有「30秒椅子站立／單腳站立／抬膝」的對應碼未經本研究核實**。物理功能表現（gait speed、chair-stand、grip 等）LOINC 確有若干碼，但**本文不臆造具體碼**。
  - **對齊步驟**：雙方先各自查 LOINC（建議以 loinc.org 搜 "chair stand"、"timed single leg stance"、"physical performance"），**有正式 LOINC 者綁 LOINC**；查無者，**比照 fall/restraint 既有慣例建自家 CodeSystem**：`https://fhir.ltcs-ng.tw/CodeSystem/ltc-fitness`（例 `chair-stand-30s`、`single-leg-stance`、`knee-lift-2min`、`movement-quality`），並在 IG 註冊 ConceptMap 對映 LOINC（有碼時）。
- TW LTC IG（`tw.iii.ltc#1.1.0`）：🟠【未證實】**TW LTC IG 目前無「體適能/物理表現」profile**（本文未在 lock 的 IG 內找到對應）。→ 體適能**不綁 TW LTC profile**，走標準 Observation + 自家/LOINC code，與 ltcs-ng「非臨床/無 TW IG 對應者走 Basic+extension 或標準資源」的既定做法一致（`MODULE-MATRIX.md:127`）。

### 2.4 與既有 36 量表並存、不衝突
- **不同 CodeSystem 命名空間**：體適能用獨立 `ltc-fitness` system，與 `AssessmentType`（barthel/cms）、`ltc-fall-event` 等各自獨立——ltcs-ng 既有做法本就是「每類一套專屬碼，不混」（`restraint.contract.ts:7`「不與壓瘡/跌倒/服務紀錄混」）。
- **不同 category**：36 量表多屬 `survey`（問卷）；體適能屬 `activity`/`exam`（量測）→ 查詢不互撈。
- **值域驗證**：ltcs-ng 對評估 Observation 有 runtime 值域硬擋（`assessment-validation.ts:12-22`，越界 400）。體適能若要同等保護，需在 IG/驗證層補對應值域規則（屬日後 ltcs-ng 施工，非本研究）。

---

## 子題 3 — 身分/租戶對映（公用機序號登入／私人端登入 → 租戶＋Patient）＋把關

### 3.1 ltcs-ng 的身分模型（實測）
token 必帶 `tenant` claim（逐物件授權基準，缺→403，`smart-token.service.ts:100-104`）、可帶 `patient`（patient-scope 必帶，否則 403，`:109-116`）、`scope`、`fhirUser`。授權全靠 token 內這幾項 + 出口逐物件 enforce。

### 3.2 PLE-Q 兩種登入的對映建議
| PLE-Q 概念 | 對映到 ltcs-ng | 把關要點 |
|---|---|---|
| **公用機序號登入**（kiosk by serial） | 序號 → 一個**租戶 + Organization/Location**（裝置屬哪個機構）；**序號本身不是授權主體** | 裝置身分≠人。任何健康資料**寫入前仍須解析到具體 Patient**（patient-scope）。序號→租戶/機構的對映表須由 ltcs-ng 端維護、不可由裝置自稱 |
| **私人端登入**（personal） | 使用者 → `fhirUser`（Practitioner 或 RelatedPerson/Patient）+ 其所屬**租戶** | 透過 SMART launch 解析 patient context（**此 launch 機制 ltcs-ng 未建，見子題1**） |

### 3.3 外部模組的授權範圍（最小權限建議）
- **給 patient-scope，綁定被施測住民**，例：
  `patient/Observation.c patient/Observation.rs patient/CarePlan.rs patient/Goal.rs patient/QuestionnaireResponse.crs`
- **禁 `user/*`、禁 `system/*`**：
  - patient-scope 享自動 launch-patient 綁定（`fhir.controller.ts:60-69` + `tenant-authz.service.ts:209`），且**不能批次 `$export`**（`fhir.controller.ts:108-110`）——攻擊面最小。
  - `system/*`＝跨租戶主金鑰，連 dev-token 都硬拒（`dev-token.controller.ts:62-64`）。
- **禁寫 Condition/Diagnosis**（無診斷紅線，見子題6）：scope 不含 `Condition.c`。

### 3.4 逐物件隔離／fail-closed（已有，外部模組自動受惠）
- 跨租戶：未標/多標/不符一律 403；寫入伺服器蓋租戶、拒客戶端竄改（`tenant-authz.service.ts`）。
- 跨病人：patient-scope 下每個 `Patient/x` 參照（含 performer/author/contained/urn/identifier-only）必須等於 launch patient，否則 403；無法釘到具體 Patient 一律 fail-closed（`tenant-authz.service.ts:124-274`）。
- 🔴 **缺口**：序號→租戶/機構/Patient 的**解析與對映層不存在**；外部客戶端**註冊**不存在；**SMART launch** 不存在。這三者是「外部模組安全上線」的前置施工（ltcs-ng 端，L 級）。

---

## 子題 4 — 單腳站/平衡 ↔ ltcs-ng 既有「跌倒風險/跌倒紀錄」連動

- ltcs-ng 現況：**有跌倒紀錄**（Observation `ltc-fall-event`，地點白名單＋傷害程度，`fall.contract.ts`；跌倒率為評鑑核心指標，`MODULE-MATRIX.md:61`）；**尚無獨立「跌倒風險評分」模組**（跌倒屬 36 量表規劃之一，Batch 3 未全建）。
- 連動可能（資料面）：
  1. PLE-Q 單腳站秒數 Observation 作為**平衡/跌倒風險的功能性前導指標**，以 `derivedFrom` 餵入 ltcs-ng 未來的跌倒風險評估；或
  2. 低於門檻時觸發 ltcs-ng 既有的 **Subscription→Flag** 事件模式（`SPEC-BASELINE.md:49` 提及事件驅動 Subscription→Flag），對照護團隊示警、建議安排跌倒防治 CarePlan review。
- 🔴 紅線界線：**風險分級/判讀由 ltcs-ng（照護端）做，PLE-Q 只給功能量測值**（無診斷）。PLE-Q 不得直接寫「高跌倒風險」這類結論性 Condition/判讀。

---

## 子題 5 — 運動目標 ↔ ltcs-ng CarePlan/Goal（運動處方）連動

- ltcs-ng 現況：`careplan.controller.ts` 以**交易 Bundle 建 CarePlan + Goal[] + Task[] + CareTeam**，全綁個案 subject、urn 內部連結、原子性（`careplan.controller.ts:28,45,121-128`）。
- 連動建議（鬆耦合）：
  - **ltcs-ng 端負責建立運動處方 CarePlan/Goal**（照護計畫是照護端職責）；**PLE-Q 讀 CarePlan/Goal** 取得處方（目標次數/秒數/頻率）→ 施測 → **寫回 Observation**（實際表現）→ ltcs-ng 更新 `Goal.achievementStatus`、`CarePlan.activity` 進度。
  - PLE-Q 需 scope：`patient/CarePlan.rs patient/Goal.rs`（讀）+ `patient/Observation.c`（寫進度）。
  - **不建議 PLE-Q 直接建整份 CarePlan 交易 Bundle**（那是 ltcs-ng careplan.controller 的職責與原子性保證範圍；外部建會繞過其商業規則）。
- Goal.target 可綁量測（measure=對應體適能 code、detailQuantity=目標值），與 PLE-Q 寫回的 Observation 形成「處方→執行→達標」閉環。

---

## 子題 6 — 風險與紅線

| 紅線 | ltcs-ng 現況 | 對聯盟的要求 |
|---|---|---|
| **無診斷/無病名** | 有 Condition 模組但外部不應取得其寫權 | PLE-Q scope **不含 Condition.c**；只寫功能量測 Observation（category=activity/exam），不寫 ICD/判讀結論 |
| **分項同意（granular consent）** | 🔴 **未實作**（ADR-002 規劃 HAPI Consent service：家屬代理/揭露同意，`ADR-002:11` 列待辦） | **外部模組讀寫住民資料前必須有 Consent 閘**；現況缺 → 真實個案資料流在 Consent 上線前**不得開**（紅線） |
| **健康資料地端境內** | ltcs-ng 全本機 HAPI+Postgres（docker） | PLE-Q 比照藥袋 OCR 規矩（`SPEC-BASELINE.md:15` 原圖不上雲、只送最小化文字）：**原始攝影影像/姿態串流留在 PLE-Q 地端，只送「計算後的數值指標」**給 ltcs-ng；若 PLE-Q 用雲端姿態辨識＝違反境內，須本機 MediaPipe/IMU |
| **多租戶越權攻防** | ✅ 已實測擋住（P0 驗收#2） | 外部模組**擴大攻擊面**：須獨立客戶端憑證、最小 patient-scope、禁 system/*，並**納入既有 A/B 跨租戶 deny 測試矩陣**重跑 |
| **對外介接** | ltcs-ng 現為 FHIR 伺服器（被呼叫方）；出站僅 BFF→HAPI | 推薦 **PLE-Q 主動 pull/push、ltcs-ng 不主動外呼**（降低對外面）；任何 ltcs-ng→PLE-Q 出站屬 QF 紅線，須 Wilson 授權 |
| **簽章/傳輸安全** | 🔴 HS256 PoC、HAPI 埠 dev 無認證 | 正式前 ltcs-ng 須上 RS256/JWKS、收 HAPI 埠、全程 TLS（`smart-token.service.ts:44`、`ADR-002:36`） |

---

## 子題 7 — 結論／不確定性／反面立場＋介面契約清單

### 7.1 結論
- **資料與授權邊界面：ltcs-ng 已成熟可接**（FHIR 代理、SMART v2 scope、多租戶逐物件 fail-closed、patient-scope 綁定，皆已實作並通過越權攻防）。
- **外部模組上線的入口面：未就緒**——OAuth/OIDC 授權伺服器、`.well-known/smart-configuration`+JWKS、外部客戶端註冊、SMART launch、分項 Consent **全部未建**（L 級施工）。
- 因此可行的推進順序：**①先凍結介面契約（本文清單）② ltcs-ng 補授權伺服器+Consent（L 級、需 Wilson 紅線）③ 以本機/測試 token 做端到端 PoC ④ 上線**。

### 7.2 不確定性（明列）
- 🟠 體適能四項的**正式 LOINC 碼未查證**（本文未臆造）；須雙方共同比對 loinc.org 後定案。
- 🟠 **TW LTC IG 是否有體適能 profile 未證實**（lock 的 IG 內未見）→ 暫定走標準 Observation + 自家/LOINC code。
- 🟠 **PLE-Q 端能否簽發/被授予 ltcs-ng 可信 JWT 未知**（本組 shared notes 空、未讀到 PLE-Q 正向研究細節）→ token 取得路徑待雙方對齊。
- 🟠 本研究為**靜態讀碼**，未啟動服務做跨系統端到端實測（純研究、不動環境）。

### 7.3 反面立場（devil's advocate）
**「現在不要做 FHIR 寫入級的緊耦合。」** 理由：ltcs-ng 的授權伺服器、Consent、客戶端註冊都還沒有；若為了讓 PLE-Q 盡快接入而暫時放寬（開 HS256 對外、或裸露 HAPI 埠、或發 user/system token），等於親手打破剛通過攻防的安全邊界＝踩北極星紅線。更穩的 MVP：**PLE-Q 先獨立運作，以「FHIR Observation Bundle 檔案匯出」或一個窄的唯讀匯入通道交換**，待 ltcs-ng 正式補齊授權伺服器+Consent 後再開即時讀寫。先凍契約、後開通道。

### 7.4 🧾 雙方要先對齊的「介面契約」清單

**A. 端點（ltcs-ng 對 PLE-Q 開放面）**
1. 讀：`GET /fhir/Patient/:id`、`GET /fhir/CarePlan?patient=`、`GET /fhir/Goal?patient=`
2. 寫：`POST /fhir/Observation`（體適能指標）、（可選）`POST /fhir/QuestionnaireResponse`
3. 禁：`$export`（patient-scope 本就禁）、`Condition` 寫、`system/*` 任何操作
4. 🔴 待建：`/authorize`、token endpoint、`/.well-known/smart-configuration`、JWKS、客戶端註冊、SMART launch（patient context）

**B. Scope（SMART v2）**
- PLE-Q 申請：`patient/Observation.crs patient/CarePlan.rs patient/Goal.rs patient/QuestionnaireResponse.crs`（最小權限、綁 launch patient）
- 明禁：`user/*`、`system/*`、`Condition.c`

**C. FHIR profile / 碼**
- 承載：`Observation`（主）、`QuestionnaireResponse`（輔，整場測驗協定）
- category：`activity` 或 `exam`（`http://terminology.hl7.org/CodeSystem/observation-category`）
- code：有 LOINC 綁 LOINC；無則自家 `https://fhir.ltcs-ng.tw/CodeSystem/ltc-fitness`（`chair-stand-30s`/`single-leg-stance`/`knee-lift-2min`/`movement-quality`）＋ ConceptMap 對映 LOINC
- value：次數→`valueInteger`；秒數→`valueQuantity{unit:'s'}`；品質→`valueQuantity`(0–100) 或 `valueCodeableConcept`
- subject：`Patient/<住民>`；device：標記 MediaPipe/IMU 來源；分組：panel `hasMember` 或 `derivedFrom`
- 不綁 TW LTC profile（無對應）；碼表須在 ltcs-ng IG 註冊後方可寫入（比照受控碼表 deny-by-default）

**D. 身分對映**
- token 必帶：`iss`（= ltcs-ng issuer）、`aud`（= ltcs-ng FHIR server）、`exp`、`client_id`、`tenant`、`patient`（patient-scope）、`scope`
- 公用機序號 → 租戶+Organization/Location（裝置非授權主體，寫入前須解析到 Patient）
- 私人登入 → `fhirUser`（Practitioner/RelatedPerson）+ 租戶 + SMART launch 取 patient
- 租戶標籤由 ltcs-ng 伺服器蓋，PLE-Q 不得自帶/竄改

**E. 錯誤處理（ltcs-ng 既有 fail-closed 碼，PLE-Q 須能解讀）**
- 403：`MISSING_TOKEN`/`INVALID_TOKEN`/`EXPIRED`/`BAD_ISSUER`/`BAD_AUDIENCE`/`MISSING_CLIENT`/`MISSING_TENANT`/`INSUFFICIENT_SCOPE`/`MISSING_PATIENT_CONTEXT`/`CROSS_TENANT`/`AMBIGUOUS_TENANT`/`UNTAGGED_RESOURCE`/`CROSS_PATIENT`/`PATIENT_SCOPE_UNBOUNDED`/`CSRF_ORIGIN_REJECTED`（`common/authz-error.ts`、各服務 throw 點）
- 契約要點：403 一律視為**安全拒絕、不可重試繞過**；寫入須帶**冪等鍵**（ltcs-ng 既有 idempotency 慣例，如 `fall-idempotency`）；越界值回 400（評估值域硬擋）
- Consent 缺失 → 預期未來新增拒絕碼（Consent 上線後）

**F. 資料境內/隱私**
- PLE-Q 原始影像/姿態串流**不離地端**；只送計算後數值；不送可識別生物特徵影像到 ltcs-ng

---

## 端末自評

🟢 **已驗證**：ltcs-ng FHIR 端點/SMART scope/多租戶逐物件 enforce/patient-scope 綁定/dev-token 限制——皆以 file:line 實讀確認。
🟡 **部分/推論**：體適能 FHIR 承載建議、連動設計、契約清單＝基於實測現況的**設計推論**，未經雙方議定或端到端實測。
🟠 **假設**：PLE-Q 定位為 SMART App client、只送數值、地端辨識——取自啟動任務背景描述，未讀 PLE-Q 原始碼/正向研究正文（shared notes 空）。
🔴 **未完成/殘留**：
1. LOINC 具體碼未查證（須上 loinc.org 核實）；
2. TW LTC IG 有無體適能 profile 未證實；
3. PLE-Q token 簽發能力未知；
4. ltcs-ng 授權伺服器/Consent/客戶端註冊/SMART launch 四大前置未建——**為本聯盟上線的真正阻擋點**，屬 L 級、須 Wilson 紅線後另立施工意圖；
5. 本文為純研究，未起服務做跨系統實測。

📝 **白話摘要**：ltcs-ng 的「門內」（讀寫資料、擋跨租戶、綁病人）已經做得很紮實、可以接外部模組；但「大門本身」（發 token 的 OAuth 伺服器、同意書 Consent、外部 App 註冊、SMART 登入取病人）還沒蓋。所以體適能資料怎麼存（用 Observation、綁 LOINC 或自家碼）、怎麼對身分、怎麼連跌倒和運動處方——這些契約現在就能先談定、先凍結；但真正讓 PLE-Q 持 token 即時讀寫，要等 ltcs-ng 把授權大門和同意書蓋好（L 級、要 Wilson 拍板）。在那之前，最穩的做法是先用檔案或本機測試 token 做 PoC，別為了趕快接而把剛通過攻防的安全邊界放寬。
