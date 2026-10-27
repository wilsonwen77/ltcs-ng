# Medication Rescue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把目前「局部測過、未接線」的 P1 藥品快選收斂成不會寫入假碼、三層 canonical 一致、可由正式入口讀取官方主檔的最小整合切片。

**Architecture:** FHIR IG 的 canonical 是唯一契約來源；後端把官方 ETL 主檔轉成穩定 DTO 並提供受保護的唯讀查詢端點；前端只消費後端 DTO，mock 僅留在測試注入，不得走正式綁碼。敏感藥袋／處方箋原圖只走地端 OCR；本機去除可識別個人的欄位並通過檢核後，才允許把最小化純文字送 Gemini，任何不確定或殘留識別資訊都 fail-closed（拒絕外送）。

**Tech Stack:** NestJS 10、Jest、React 18、Vitest、FHIR R4、TypeScript。

**Spec:** `docs/SPEC-medication-subsystem.md`

## Global Constraints

- canonical 固定使用 `https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode`，不得由前後端自行再定義另一個網址。
- 正式前端不得把 mock／fixture 健保碼包裝成可提交的 FHIR Coding。
- 快選只查本地官方主檔，不在每次鍵擊呼叫外部 API。
- 尚未生效或已失效的藥品不得列為可選；空白中文名不得當正常候選。
- 藥袋／處方箋原圖不得送 Gemini 或其他外部雲端 AI；必須先在本機 OCR，移除姓名、病人編號、身分證字號及其他可識別欄位（電話、地址、生日、條碼／QR 等），通過去識別檢核後才可送最小化純文字。
- 不修改、提交或清除現有約 140 個非本批的 StructureDefinition 日期變更。
- 不部署正式環境、不傳真人資料、不啟用金流、法律簽核或對外發布。

## Review Focus

- 前端 fixture 假碼不得穿過正式綁碼函式；由 Task 1 的 deny 測試固定。
- canonical 或版本不一致必須由跨層契約測試擋下；由 Task 1 固定。
- 未生效、已失效及中文名空白資料不得進候選；由 Task 2 固定。
- 後端主檔缺失、損壞或權限不足時必須 fail-closed，不得退 mock；由 Task 3 固定。
- 原圖、未去識別文字或去識別檢核不確定時，嘗試選用外部 provider 必須以穩定錯誤碼拒絕；本批先修規格與建立後續實作阻擋，未有守衛前維持 blocked。

---

### Task 1: 單一健保碼契約與假碼阻擋

**Files:**
- Create: `backend/src/medication/medication.contract.ts`
- Create: `backend/test/medication-contract.spec.ts`
- Modify: `backend/src/medication/etl/build-master.ts`
- Modify: `frontend/src/api/medication.ts`
- Modify: `frontend/src/__tests__/medication.test.tsx`

**Interfaces:**
- Produces: `NHI_DRUG_CODE_SYSTEM`、`MedicationCandidateDto`、`MedicationDetailDto`。
- Consumes: FHIR IG canonical `https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode`。

- [ ] **Step 1: Write failing contract tests**
  - 後端 ETL CodeSystem URL 必須等於唯一 canonical。
  - 前端正式綁碼必須拒絕 `source: 'mock'` 或不存在於正式資料來源的候選。
  - DTO 欄位固定為 `nhiCode/nameZh/nameEn/form/dose/doseUnit/manufacturer/atcCode/atcLabel/highAlert/controlled`。
- [ ] **Step 2: Run tests and verify RED**
  - `cd backend && npm test -- --runInBand test/medication-contract.spec.ts`
  - `cd frontend && npm test -- --run src/__tests__/medication.test.tsx`
- [ ] **Step 3: Implement the smallest shared contract changes**
  - ETL URL 改用唯一 canonical；前端 production path 不再從 mock 建正式 Coding。
- [ ] **Step 4: Run targeted tests and verify GREEN**
- [ ] **Step 5: Run backend/frontend typecheck**

### Task 2: 官方主檔有效性與搜尋服務

**Files:**
- Modify: `backend/src/medication/medication-master.service.ts`
- Create: `backend/test/medication-master.spec.ts`

**Interfaces:**
- Consumes: `DrugConcept`、Task 1 DTO。
- Produces: `search(q, limit, asOf)`、`getByCode(code, asOf)` 的有效資料結果。

- [ ] **Step 1: Write failing validity tests**
  - 民國日期早於／等於 as-of 放行，晚於 as-of 拒絕；`9991231` 視為未失效。
  - 空白中文名、空健保碼、已失效資料不得進索引。
  - 主檔不存在或 JSON 壞列維持 `isReady=false`／回空，不回 mock。
- [ ] **Step 2: Run `npm test -- --runInBand test/medication-master.spec.ts` and verify RED**
- [ ] **Step 3: Implement minimal filtering and DTO mapping**
- [ ] **Step 4: Verify GREEN and benchmark the real 45,217-row master under the `<150ms` target**
- [ ] **Step 5: Run the full backend suite**

### Task 3: 後端受保護入口

**Files:**
- Create: `backend/src/medication/medication.module.ts`
- Create: `backend/src/medication/medication.controller.ts`
- Modify: `backend/src/app.module.ts`
- Create: `backend/test/medication-api.spec.ts`

**Interfaces:**
- Consumes: Task 2 service。
- Produces: `GET /medication/search?q=&limit=`、`GET /medication/:nhiCode`。

- [ ] **Step 1: Write failing HTTP allow/deny/dependency tests**
  - 有合法 session/scope 可查；無 token、錯 scope、非法 query/limit 拒絕。
  - 主檔未就緒回穩定 503 錯誤碼，不退假資料。
  - 回應只含 DTO 白名單，不外洩價格歷史或內部 join 資訊。
- [ ] **Step 2: Run test and verify RED**
- [ ] **Step 3: Implement module/controller and register in AppModule**
- [ ] **Step 4: Verify GREEN, then run full backend test/build**

### Task 4: 前端真資料入口

**Files:**
- Modify: `frontend/src/api/medication.ts`
- Modify: `frontend/src/components/medication/QuickSelect.tsx`
- Create: `frontend/src/pages/MedicationPage.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/components/AppShell.tsx`
- Modify: `frontend/src/i18n/locales/zh-Hant.ts`
- Modify: `frontend/src/__tests__/medication.test.tsx`

**Interfaces:**
- Consumes: Task 3 HTTP DTO。
- Produces: 登入後可到達的藥品快選頁與選取事件。

- [ ] **Step 1: Rewrite tests first for async backend results, loading/error/empty states and route reachability**
- [ ] **Step 2: Verify RED because current component only searches mock and has no route**
- [ ] **Step 3: Implement backend fetch, route and navigation; remove production mock fallback**
- [ ] **Step 4: Verify targeted tests, then full frontend test/build**

### Task 5: OCR／規格／進度去殘響

**Files:**
- Modify: `docs/SPEC-medication-subsystem.md`
- Modify: `SPEC-BASELINE.md`
- Modify: `docs/MODULE-MATRIX.md`
- Modify: `docs/DOC-REGISTRY.md`
- Modify: `docs/PROGRESS.md`
- Modify: `STATUS.md`

**Interfaces:**
- Produces: 唯一有效的 OCR、用藥史／醫囑／給藥執行和交付狀態說明。

- [ ] **Step 1: Back up every dirty documentation target and inspect its current diff**
- [ ] **Step 2: Replace sensitive-OCR echoes with local-image/local-OCR plus verified deidentified-text-only Gemini policy, and mark legal-signature claims as pending legal/security decision**
- [ ] **Step 3: Separate MedicationStatement、MedicationRequest、MedicationAdministration responsibilities in the matrix**
- [ ] **Step 4: Record `written/tested/integrated/committed` separately; do not call P1 complete before Tasks 1–4 pass**
- [ ] **Step 5: Append one registry change notice without rewriting history**

### Task 6: L 級驗收與交付

**Files:**
- Create or update only the project-approved task-bound evidence/manifest path after confirming the existing registry role.

**Interfaces:**
- Consumes: Tasks 1–5 accepted deltas。
- Produces: module-acceptance receipt、closureAudit、repositoryControl、finalGate。

- [ ] **Step 1: Run backend/frontend full tests and builds; run FHIR typecheck/structural/deny/mutation checks**
- [ ] **Step 2: Run official FHIR L2 for the current 70 profiles＋17 extensions＋P1 terminology; timeout/nonzero remains red**
- [ ] **Step 3: Prove one intentional contract violation is blocked with stable nonzero/error code**
- [ ] **Step 4: Request one batched non-author review, repair Critical/Major, and rerun affected checks**
- [ ] **Step 5: Inspect explicit paths, fresh secret-path scan, commit only accepted rescue targets, and record baseline/delivery commits**
- [ ] **Step 6: Run `bash ~/.claude/scripts/quality-check.sh --manifest <manifest-path>`; only exit 0 permits completion claim**

## Self-review result

- Spec coverage intentionally limited to the urgent P1 integration slice; P2 weekly sync、RxNorm mapping、OCR deidentification guard implementation、VPN、藥師簽核、法律效力及正式部署 remain separate projects.
- Type names are defined once in Task 1 and consumed by later tasks.
- Every production behavior change has a failing-test-first step.
- The plan preserves unrelated dirty files and keeps FHIR date-only churn out of this delivery.
