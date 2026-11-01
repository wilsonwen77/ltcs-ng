# Pharmacist Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 以 MODULE-MATRIX Batch 6「伙食藥品／用藥」為單一模組邊界，完成藥師工作台、紙本輸入、正式藥品主檔、受控 CSV 與 FHIR 用藥閉環；VPN 參考模式只是同一模組的 UI 變體。

**Architecture:** 本工作不再以零散頁面或端點為交付單位，而以 Batch 6 Medication 子模組為交付單位。共用 CSV 安全契約與地端 OCR opaque handle 先成為 foundation；其上才接藥師雙模式 UI，最後才接人工確認、FHIR 寫入與 readback。既有工作台與 CSV 預覽是 scaffold，不代表模組完成。

**Tech Stack:** React、TypeScript、React Router、Vitest、Testing Library、既有 i18next。

**Spec:** `docs/superpowers/specs/2026-11-01-pharmacist-workbench-design.md`

## Global Constraints

- 原始藥袋／處方影像不上傳 Gemini 或其他外部雲端 AI。
- OCR 候選未經人工確認不得寫入正式 FHIR。
- CSV 受租戶／病人範圍、權限、審計與正式藥品碼驗證約束。
- 不接正式健保 VPN、申報、官方計價或新增假健保碼。

## Review Focus

- 模式切換不能改變資料與權限：由頁面測試固定。
- 手機拍照必須使用 environment capture 且不自動送雲端：由 DOM／狀態測試固定。
- CSV 欄位錯誤、空檔、未知健保碼不能進入確認狀態：由 CSV utility 測試固定。
- CSV 匯出不得包含姓名、身分證字號或影像內容：由輸出測試固定。
- 非 opaque patient id 不得建立工作台：由路由守衛測試固定。

## 模組邊界與完成定義（本次修正）

**唯一 owner：Batch 6／Medication 子模組。** 下列項目在同一模組驗收前不可分開宣稱完成：

1. **Foundation**：正式藥品主檔唯讀查詢、canonical NHI system、CSV schema registry、租戶／scope。
2. **紙本輸入**：處方箋／藥袋／其他紙本 → 地端 opaque source handle → 本地 OCR 狀態；原圖不上雲。
3. **藥師工作台**：便利模式與 VPN 參考密集模式共用同一資料層；候選只能人工確認。
4. **用藥閉環**：確認後才可進 `MedicationRequest`／`MedicationStatement`／`MedicationAdministration`，每筆要有 readback、冪等與審計。
5. **CSV**：先預覽與逐列驗證，再依模組 adapter 匯入／匯出；不得把通用 CSV 預覽端點當成所有資料已完成。

### 不再採用的施工方式

- 不再為每個 UI 入口各自新增一個孤立 API。
- 不再以「前端測試通過」標示藥品模組完成。
- 不再在正式藥品主檔未接通前接受任何藥碼列。
- 不再把 CSV、OCR、VPN、FHIR 寫入拆成彼此無依賴的平行完成項。

---

### Task 1: Batch 6 foundation — CSV schema and official drug master gate

**Files:**
- Create: `frontend/src/api/pharmacistCsv.ts`
- Test: `frontend/src/__tests__/pharmacistCsv.test.ts`

**Interfaces:**
- Produces `parsePharmacistCsv(text: string): { headers: string[]; rows: Record<string,string>[]; errors: string[] }` and `exportPharmacistCsv(rows): string`.
- CSV export fields are limited to `patientId,documentType,drugCode,status,recordedAt`.

- [ ] Write failing tests for valid parse/export, malformed rows, unknown `drugCode`, and forbidden PII headers.
- [ ] Run targeted tests and confirm RED.
- [ ] Implement strict CSV parsing with quoted-field support, header allowlist, row length checks, and no FHIR write.
- [ ] Run targeted tests and confirm GREEN.
- [ ] 將前後端 CSV schema 共用欄位與正式藥品主檔查碼契約對齊；目前 `3e87bca`／`fa711fc` 僅標為 scaffold。
- [ ] Commit `feat(pharmacy): close batch6 csv and drug-master foundation`.

### Task 2: Batch 6 paper intake — local OCR source handle

**Files:**
- Create: `frontend/src/pages/PharmacistWorkbenchPage.tsx`
- Create: `frontend/src/__tests__/pharmacist-workbench.test.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/i18n/locales/zh-Hant.ts`

**Interfaces:**
- Route: `/pharmacy-workbench`.
- Modes: `convenience | vpn`.
- File inputs: `accept="image/*,.csv"`; image input includes `capture="environment"`.

- [ ] Write failing tests for route render, mode switch, camera input, opaque handle creation, expiry, and no external provider call.
- [ ] Run targeted tests and confirm RED.
- [ ] 接既有 `infra/ocr-worker` producer／source registry；頁面只保存 opaque handle 與本地狀態，便利／VPN 兩模式共用資料層。
- [ ] Run targeted tests and confirm GREEN.
- [ ] Run frontend full suite and typecheck.
- [ ] Commit `feat(pharmacy): add switchable pharmacist workbench`.

### Task 3: Batch 6 medication closure — pharmacist confirmation and FHIR readback

**Files:**
- Modify: `docs/PROGRESS.md`
- Modify: `docs/DOC-REGISTRY.md`

- [ ] 只有正式藥品主檔命中且藥師確認後，才呼叫既有 MedicationRequest／MedicationStatement／MedicationAdministration API。
- [ ] 補 allow／deny／dependency／mutation／blocked-violation 測試與 readback 證據。
- [ ] 在模組驗收前不得宣稱 Batch 6 Medication 完成。

### Task 4: Module acceptance and handoff

**Files:** `docs/PROGRESS.md`, `docs/DOC-REGISTRY.md`, `docs/evidence/`

- [ ] 一次批次審查整個 Batch 6 Medication，不對每個小提交自我宣稱驗收。
- [ ] 記錄前端、後端、OCR、FHIR/HAPI、CSV 五側證據與殘留。
- [ ] Run `git diff --check` and the executable final gate before marking the module accepted.
