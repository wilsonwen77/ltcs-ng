# LTCS-NG 功能域收斂與救援路線

> 目的：把原始採樣站 238 個頁面／模組，收斂成可驗收的功能域；功能域完成前，不以單一頁面或單一 API 宣稱完成。
> 基準：`docs/SYSTEM-MAP.md`、`docs/MODULE-MATRIX.md`、`docs/evidence/original-parity-baseline-20261101.md`。

## 交付規則

1. 每個功能域有一個 owner、scope、non-goals、manifest 與整合驗收。
2. 🟢 可施工域先完成；🔴 金流、法規、政府介接與生命安全域隔離，等待正式規格與 Wilson 裁定。
3. 第一波五模組（Medication、菜單、倉儲、照顧者支持、輔具登記）先完成正式 deployment closure，再開下一波。
4. 原始 238 模組只作 parity 追蹤，不作 238 次獨立交付。

## 功能域波次（初版）

| 波次 | 功能域 | 代表原始模組 | 狀態 | 交付條件 |
|---|---|---|---|---|
| 1 | 用藥與藥師工作台 | Medication／紙本 OCR／eMAR | 🟡 收尾 | 正式 agent、真機 E2E、FHIR readback、final gate |
| 1 | 菜單與飲食醫囑 | Menu／NutritionOrder | 🟡 收尾 | 菜單排程、飲食醫囑、隔離測試 |
| 1 | 倉儲與庫存 | Inventory／InventoryItem | 🟡 收尾 | 庫存異動、租戶隔離、匯入匯出 |
| 1 | 照顧者支持 | RelatedPerson／支持服務 | 🟡 收尾 | 個案綁定、支持紀錄、權限測試 |
| 1 | 輔具登記 | Device／評估附件 | 🟡 收尾 | 登記、附件、狀態機、權限測試 |
| 2 | 機構、人員與角色 | Organization／Practitioner／Role | 🟢 可施工 | 機構樹、角色生命週期、授權矩陣 |
| 2 | 個案與入住 | Patient／Episode／Coverage | 🟢 可施工 | 開案、入住、跨租戶隔離 |
| 2 | 床位與入住配置 | Location／BedAssignment | 🟢 可施工 | 床位狀態機、入住指派 |
| 2 | 評估量表 | Questionnaire／Response／Observation | 🟡 條件就緒 | 36 量表分批、值域與官方 validator |
| 2 | 照護計畫與目標 | CarePlan／Goal／Task | 🟡 條件就緒 | 評估連動、目標追蹤 |
| 3 | 排班、派工與交通 | Schedule／Slot／Appointment／Transport | 🟡 條件就緒 | 衝突檢查、人力規則、交通流程 |
| 3 | 服務紀錄與交班 | Procedure／Communication／Task | 🟢 部分完成 | 全流程整合、列印與看板 |
| 3 | 生理測量與臨床紀錄 | Observation／Vital／Fall／Wound | 🟢 部分完成 | 趨勢、統計、臨床值域 |
| 3 | 統計、儀表板與報表 | Measure／MeasureReport | 🟡 部分完成 | 來源可追溯、月份邊界、匯出 |
| 4 | 評鑑自評 | Measure／DocumentReference | 🟡 骨架可做 | 官方配分資料到位後驗收 |
| 4 | CSV 受控匯入匯出 | 各功能域 adapter | 🟡 基礎已備 | schema、預覽、逐列驗證、審計 |
| 5 | 請款與費率 | ChargeItem／Claim／Invoice | 🔴 待官方規格 | 官方碼表與費率、金流驗收 |
| 5 | 政府申報與上傳 | Bundle／Task／外部 API | 🔴 官方規格已到位(MOHW API 2.2.1)、待 Wilson 逐案凍結 | 現行版 API、重送冪等、對外審查；介面解析見 `AUTO-DEV-BLUEPRINT-20261117.md §3.1` |
| 5 | 薪資與抽成 | PayrollRun | 🔴 待裁定 | 計算規則、個資、金流驗證 |
| 5 | 意外通報與法定告警 | Incident／Notification | 🔴 待裁定 | 法定期限、outbox、告警升級 |

## 目前決策

- 下一個施工單位是「第一波五模組正式交付收尾」，不是新增零散頁面。
- 第一波通過後，直接進入波次 2 的機構／人員／個案／床位功能域。
- 波次 5 紅線域不阻塞一般照護功能，但保留在 parity ledger。
