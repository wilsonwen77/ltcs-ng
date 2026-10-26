# 前端個案入案（Intake）規劃書 — 「一次輸入、自動跑完後續」

> 狀態：📋 **規劃（未施工）**。作者＝Lane-F（前端）。獨佔檔，勿由他人改寫。
> 北極星：好用便利真實服務（床邊省力）。對齊 `SPEC-BASELINE.md`（全面 FHIR-native）、`docs/ADR-002-授權架構.md`（httpOnly cookie）。
> 最後更新：2026-10-23 台北。
> ⚠️ 真 UI 施工需 Wilson 擴凍結意圖；本檔規劃到「可直接開工」程度，不含產品碼。

## 0. 範圍 / 非目標 / 依賴 / 驗收 / 停止條件

- **目標**：照服員/個管在**單一畫面一次填完**入案必要資料，送出後由 BFF **自動串起** FHIR 建檔→初評→照護計畫→派工，前端只需確認，不逐頁手動建。
- **非目標（本期不做）**：排班最佳化演算法、計價/申報、家屬 App 代理授權、eMAR 閉環（屬其他 lane / 後期）。
- **依賴**：
  - 授權：cookie session（已完成，`src/auth/auth.ts`）；入案需 **寫入 scope**（`user/Patient.c`、`user/Observation.c`、`user/CarePlan.c`、`user/CareTeam.c`、`user/Task.c` 或 `ServiceRequest.c`）——需 Lane-B dev-token 支援帶入寫 scope（目前預設 `user/*.rs` 唯讀，**待確認/擴充**）。
  - 後端 BFF 需提供「入案聚合端點」（見 §2 方案 A）或前端自行編排（方案 B）。**此為跨 lane 契約，須與 Lane-B 對齊**。
  - FHIR 型別與 extension 契約沿用 `src/api/fhir.ts`（`https://ltcs-ng.example/fhir/StructureDefinition/{subsystem,bed,cmsLevel,...}`）。
- **驗收（可測）**：
  1. 單一畫面可一次填完 §1 必填欄位、前端即時驗證（必填/格式/CMS 等級枚舉）。
  2. 送出成功 → 畫面顯示「已建立」＋可點進新個案詳情（資料來自後端，非前端捏造）。
  3. 後端不可用 / 授權不足 → **fail-closed**：顯示明確失敗、**不**產生假個案、不部分殘留（見 §2 交易性）。
  4. 全畫面與結果**無真名外露**（§3 去敏鐵規），截圖安全。
- **停止條件（紅線，停下報 Wilson/控制中樞）**：寫 scope 無法取得；入案聚合端點契約未定；交易性（部分失敗回滾）後端無法保證；去敏在真實資料情境與臨床需求衝突。

## 1. 單一輸入畫面流（個案入案）

單頁、行動優先、大觸控；**分區但同頁**（不跳頁），可捲動，底部固定「送出」。欄位對應 `PatientCase`（`src/types.ts`）+ 初評。

| 分區 | 欄位 | 型別/驗證 | FHIR 落點 |
|---|---|---|---|
| 基本 | 子系統(居家/日照/住宿) | 必填, enum `Subsystem` | Patient.extension/subsystem |
| 基本 | 姓名 | 必填字串（**顯示即遮罩**，見 §3） | Patient.name（後端存，前端顯示遮罩）|
| 基本 | 性別 / 出生日期 | 必填 / date | Patient.gender / birthDate |
| 基本 | 機構租戶 | **唯讀**，來自 session.tenant | Patient.managingOrganization |
| 服務 | 服務型態 / 床號(住宿) | 字串 / 條件必填 | extension/agencyType, bed |
| 失能 | CMS 失能等級 | 必填 enum（第1–8級） | 初評 Observation `cms-level` |
| 失能 | 身障程度 / 巴氏量表分數 | enum / 0–100 | extension/disabilityDegree、Observation `barthel` |
| 生活 | 居住狀況 / 常用語言 / 福利身份 | enum/字串 | extension/livingStatus,language,welfare |
| 聯絡 | 主要聯絡人關係 | enum（不收真名/電話於 PoC） | extension/primaryContactRelation |

- **一次填完**：預設值（tenant 自帶、子系統沿用目前切換）、鍵盤/輸入法最佳化、enum 用大按鈕/下拉、即時 inline 驗證、送出前彙總確認列。
- **草稿**：未送出內容存 `sessionStorage`（**僅非敏感欄位**，關分頁即失效；姓名等敏感不落 storage，對齊 storage:A）。

## 2. 送出後 BFF 自動串接（呼叫序列）

**方案 A（推薦）**：BFF 提供單一聚合端點 `POST /intake/case`，交易性（全成功或全回滾），回新個案摘要。前端一次呼叫、fail-closed 單純。
**方案 B（備選）**：前端依序呼叫 FHIR transaction Bundle；交易性靠 FHIR `Bundle(type=transaction)`。前端較複雜、部分失敗處理難。
→ **建議 A**：交易性與租戶蓋章在後端保證（對齊 Gate#4 寫入端 tenant 強制），前端不編排多步寫入。最終採 A/B 待與 Lane-B 定。

```mermaid
sequenceDiagram
  participant U as 照服員(前端)
  participant BFF as BFF(/intake/case)
  participant FHIR as HAPI FHIR
  U->>BFF: POST /intake/case {基本,服務,失能,生活,聯絡}  (cookie)
  Note over BFF: 驗 scope+tenant；開交易
  BFF->>FHIR: create Patient (蓋 tenant, extension)
  BFF->>FHIR: create Observation×N (cms-level, barthel) subject=Patient
  BFF->>FHIR: create CarePlan (status=active, subject=Patient)
  BFF->>FHIR: create CareTeam (指派個管/照服員)
  BFF->>FHIR: create Task/ServiceRequest (首訪派工)
  FHIR-->>BFF: 全部 2xx
  BFF-->>U: 201 {patientId, carePlanId, 摘要}  (無 token/無真名)
  Note over BFF: 任一步失敗→回滾、回 4xx/5xx（前端 fail-closed）
```

- **前端對接**：送出→loading→201 導向 `/cases/{id}`（資料重新由 `getCase` 經 cookie 取）；非 2xx→顯示失敗、不進詳情、不留假資料。
- **冪等**：前端帶 `Idempotency-Key`（UUID），避免重送重複建案（契約待 Lane-B 確認）。

## 3. 去敏鐵規在 UI 的呈現（不得顯真名）

鐵規：**人員（照服員/個管/督導）姓名一律英文亂碼、不得顯真名**；**個案姓名遮罩**（姓＋○，`maskName`）。

- **個案姓名**：沿用 `src/api/fhir.ts` `maskName`（PROD 強制遮罩不可關）；清單/詳情/截圖一律「陳○○」。入案輸入框可暫顯所填字，送出後顯示即遮罩。
- **人員姓名**：UI 一律顯示**英文亂碼代號**（如 `Staff-7F3A`、`CM-22B9`），由後端 displayRole/識別碼產生，**前端不渲染人員真名**；CareTeam/派工指派對象只顯代號。
- **PoC 示範資料**：本就去敏（合成）；入案 demo 用合成姓名。
- **防外露**：無真名進 URL/query、無真名寫入 storage/log、aria-label 也用遮罩值。

## 4. 原型技術計劃（React18 + Vite）

沿用現有架構（cookie auth、`useApp`、`api/*`、行動優先 CSS）。新增：

| 元件/檔 | 職責 |
|---|---|
| `src/pages/IntakePage.tsx` | 單頁表單容器、分區、送出、結果/錯誤 |
| `src/components/intake/FieldSection.tsx` | 分區容器（標題+欄位插槽） |
| `src/components/intake/fields/*` | enum 大按鈕、CMS 等級選擇、數值輸入（受控、驗證） |
| `src/state/useIntakeForm.ts` | 表單狀態 + 驗證 + 草稿(sessionStorage 非敏感) |
| `src/api/intake.ts` | `submitIntake(payload)`→`POST /intake/case`（credentials:'include'、Idempotency-Key、fail-closed 拋錯） |
| `src/lib/staffAlias.ts` | 人員真名→英文亂碼代號（§3） |
| 路由 | `App.tsx` 加 `/intake`（RequireAuth 保護）；首頁「新增個案」入口 |
| 測試 | `__tests__/intake.test.tsx`（驗證/必填/fail-closed/去敏）＋ `api/intake` 契約測試 |

- **狀態**：表單用本地 `useReducer`（`useIntakeForm`）；提交結果不存全域，導向詳情由 `getCase` 取。
- **驗證**：純函式、可單測；送出前 disable 直到必填齊全。
- **與授權整合**：IntakePage 在 `RequireAuth` 內；`submitIntake` 靠 cookie；401/403→fail-closed 顯示「無權限/請重新登入」。

## 5. 可施工拆解（ticket 級，待 Wilson 擴凍結意圖後開工）

1. T1 `useIntakeForm` + 驗證純函式 + 單測（無 UI 依賴）。
2. T2 `api/intake.ts` + 契約測試（mock fetch、fail-closed、Idempotency-Key、credentials）。
3. T3 `IntakePage` + 分區元件（行動優先、a11y、遮罩顯示）。
4. T4 路由 `/intake` + 首頁入口 + 導向詳情。
5. T5 `staffAlias` 去敏 + 去敏測試（人員代號、個案遮罩、截圖無真名）。
6. T6 整合測試（送出→201→詳情；非 2xx→fail-closed）。
- 每 T 收工交 Codex 非作者複審；**T2/T6 依賴 Lane-B 的 `/intake/case` 契約**（阻塞項，先與 Lane-B 對齊）。

## 6. 待控制中樞/Lane-B/Wilson 決定
- 🔴 入案採**方案 A（聚合端點 `/intake/case`）**還是 B（前端編排 transaction Bundle）？建議 A。
- 🔴 寫入 scope 與 dev-token 是否支援帶寫 scope（目前唯讀 `user/*.rs`）。
- 🟠 Idempotency-Key 契約、CareTeam/Task 的最小必填、CMS 等級枚舉權威來源（TW LTC IG）。
- 🟠 真 UI 施工需 Wilson 擴凍結意圖（本檔僅規劃）。
