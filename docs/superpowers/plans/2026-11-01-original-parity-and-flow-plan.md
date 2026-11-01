# 原始採樣完整度與流程超越 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立可追蹤的原站功能差異矩陣，並以三條完整垂直流程逐批提升 LTCS-NG 的功能覆蓋與操作效率。

**Architecture:** 以原始採樣 inventory 為外部基準，`docs/MODULE-MATRIX.md` 為唯一差異狀態；共用 UI/API/FHIR/權限元件由單一 writer 維護，業務模組依垂直流程分批施工。每批均有獨立測試與整合證據。

**Tech Stack:** React + Vite + Vitest；NestJS + Jest；HAPI FHIR R4；Redis/BullMQ；FHIR IG generators。

**Spec:** `docs/superpowers/specs/2026-11-01-original-parity-and-flow-design.md`

## Global Constraints

- 原始基準：`D:/life/LTCS-inventory`，238 模組、378 頁、1,083 API。
- 現行規格以 `SPEC-BASELINE.md`、`docs/MODULE-MATRIX.md`、`docs/DOC-REGISTRY.md` 為準。
- 不捏造官方金額、健保／給付碼、申報 API 或評鑑配分。
- 每個 M/L 批次必須有 allow、deny、dependency 測試；L 批次另加 mutation 與故意違規阻擋。
- 不部署正式環境、不使用真人資料、不做破壞性資料庫動作。

## Review Focus

- 原始頁面存在但沒有真正讀寫流程：由差異矩陣與垂直流程 smoke test 鎖定。
- 同一資料重複輸入造成流程變慢：由跨頁資料流測試鎖定。
- UI 顯示成功但 HAPI 沒有落地：由 readback／隔離 HAPI 測試鎖定。
- patient／tenant 權限在看板與統計被繞過：由 allow/deny/dependency 測試鎖定。
- 官方碼表缺失時被誤當正式值：由紅線狀態與靜態掃描鎖定。

### Task 1: 建立原始採樣差異矩陣基線

**Files:**
- Modify: `docs/MODULE-MATRIX.md`
- Modify: `docs/SYSTEM-MAP.md`
- Modify: `docs/DOC-REGISTRY.md`
- Test/Evidence: `docs/evidence/original-parity-baseline-20261101.md`

**Interfaces:**
- Consumes: `D:/life/LTCS-inventory/06_全系統模組地圖.md`、`01_SITEMAP_框架地圖.md`、`07_研究成果總紀錄.md`。
- Produces: 每個原站模組的唯一狀態、現行路由／backend domain／FHIR 對應與 owner 欄位；不改產品程式。

- [x] 匯入原站三子系統模組清單與頁面／API 數量，保留來源路徑。
- [x] 對照現行前端路由、後端 domain、FHIR profile，標記 `已完成/部分完成/未開始/重設計/紅線待裁`。
- [x] 為第一條垂直流程標出開案、評估、照護計畫、排班的缺口與證據位置。
- [x] 以一致欄位與計數檢查矩陣，並記錄無法一對一對應的原站模組。
- [x] 更新文件登記與進度日誌，明確列出 Claude/其他 AI 接手前置：先讀本設計、矩陣與來源 inventory，不得把部分完成標綠。

### Task 2: 開案 → 評估 → 照護計畫 → 排班垂直流程

**Files:**
- Modify: `frontend/src/**`（限流程缺口）
- Modify: `backend/src/**`（限流程缺口）
- Test: 對應 frontend/backend 測試與隔離 HAPI evidence

**Interfaces:**
- Consumes: Task 1 的矩陣狀態與既有 `/intake/case`、assessment、careplan、appointment 契約。
- Produces: 一次輸入可沿流程帶入，且每一段有 readback、權限與錯誤證據。

- [ ] 先寫跨頁流程失敗測試：前一步資料不可安全帶入下一步時，顯示可理解錯誤且不得假成功。
- [ ] 補共用流程狀態與導覽，避免重複輸入個案／服務基本資料。
- [ ] 補後端 readback、tenant/patient deny 與冪等測試。
- [ ] 跑前端全量、後端定點與隔離 HAPI；未有 HAPI 活證不得標完成。

### Task 3: 床邊服務 → 給藥／照護紀錄 → 交班 → 品質統計垂直流程

**Files:**
- Modify: `frontend/src/**`（床邊操作與個案主頁入口）
- Modify: `backend/src/**`（服務紀錄與聚合缺口）
- Test: UI click smoke、API allow/deny、統計隔離測試

**Interfaces:**
- Consumes: 既有 medication、service record、handover、vital/fall/wound/stat 模組。
- Produces: 一次床邊輸入可生成紀錄、交班線索與品質統計資料，不重複輸入。

- [ ] 先建立床邊流程 click smoke 與空狀態／錯誤狀態測試。
- [ ] 接通共用個案主頁入口與回返路徑，保留 opaque id 與去敏規則。
- [ ] 驗證 eMAR／服務紀錄／交班／統計的資料來源與時間範圍一致。
- [ ] 執行前端、後端、Redis/HAPI（若流程需要）驗證並更新矩陣。

### Task 4: 申報準備與紅線隔離

**Files:**
- Modify: `backend/src/**`、`frontend/src/**`、`docs/**`（限非金額骨架與紅線標記）
- Test: contract tests、fail-closed tests

**Interfaces:**
- Consumes: 服務紀錄與品質統計的受控資料。
- Produces: 不含未核准金額／政府碼的申報準備資料與待補官方資料清單。

- [ ] 先以規格測試鎖定金額、官方碼、部分負擔缺資料時的 fail-closed 行為。
- [ ] 只建立可追溯的申報準備投影，不連正式政府 API。
- [ ] 以靜態掃描與 manifest 確認沒有前端假健保碼進正式 FHIR。

## Execution Order

先完成 Task 1，再依序推進 Task 2、Task 3；Task 4 只能在紅線資料來源獲 Wilson／官方正本授權後進入正式接線。每一批完成後由控制中樞重跑關鍵測試、更新矩陣與進度，不以測試 skip 當通過。
