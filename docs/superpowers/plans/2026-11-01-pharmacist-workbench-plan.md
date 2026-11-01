# Pharmacist Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 建立可在便利模式與健保 VPN 參考密集模式間切換的藥師工作台，支援紙本拍照入口與受控 CSV 預覽匯入／匯出。

**Architecture:** 新增獨立工作台頁面，沿用既有藥品給藥 API 與 i18n；模式只改呈現層。CSV 與拍照先停在本地預覽／opaque handle 狀態，不直接寫 FHIR，後續再接既有地端 OCR pipeline。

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

---

### Task 1: CSV safety utility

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
- [ ] Commit `feat(pharmacy): add safe csv preview contract`.

### Task 2: Pharmacist workbench UI

**Files:**
- Create: `frontend/src/pages/PharmacistWorkbenchPage.tsx`
- Create: `frontend/src/__tests__/pharmacist-workbench.test.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/i18n/locales/zh-Hant.ts`

**Interfaces:**
- Route: `/pharmacy-workbench`.
- Modes: `convenience | vpn`.
- File inputs: `accept="image/*,.csv"`; image input includes `capture="environment"`.

- [ ] Write failing tests for route render, mode switch, camera input, CSV preview only, and no FHIR fetch on import.
- [ ] Run targeted tests and confirm RED.
- [ ] Implement route-guarded page with convenience default, VPN dense table view, mode toggle, camera/file intake panel, and CSV preview/errors.
- [ ] Run targeted tests and confirm GREEN.
- [ ] Run frontend full suite and typecheck.
- [ ] Commit `feat(pharmacy): add switchable pharmacist workbench`.

### Task 3: Documentation and acceptance record

**Files:**
- Modify: `docs/PROGRESS.md`
- Modify: `docs/DOC-REGISTRY.md`

- [ ] Record delivered scope, tests, and explicit residuals (real OCR handle, backend CSV, HAPI, VPN/API).
- [ ] Run `git diff --check` and commit `docs(progress): record pharmacist workbench`.
