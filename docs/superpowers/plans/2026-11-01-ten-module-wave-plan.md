# 十模組連續施工波次計畫

> 施工方式：一次規劃十個模組，但每輪只完成一個模組的可用閉環；每個模組獨立測試、commit、進度登記。不得以單一頁面或單一 API 宣稱完成。

## 波次順序

### 第一波（五模組整批交付，不分次結案）

Medication → 菜單／伙食 → 倉儲／庫存 → 照顧者支持 → 輔具登記

第一波五個模組必須全部完成後，才進行一次批次驗收與對外回報；中途不以單一模組完成作為本波交付，也不提前切換後五模組。

| 序 | 模組 | FHIR／範圍 | 施工狀態 | 紅線排除 |
|---:|---|---|---|---|
| 1 | Batch 6 Medication／藥師工作台 | MedicationStatement、MedicationRequest、OCR worker | 🟡 進行中 | 不做醫師電子簽章、申報 |
| 2 | 菜單／伙食 | NutritionOrder、Menu | ⏳ 待前一模組 | 不做費率與給付 |
| 3 | 倉儲／庫存 | InventoryItem、庫存異動 | ⏳ 待前一模組 | 不做採購金流 |
| 4 | 照顧者支持 | RelatedPerson、支持服務記錄 | ⏳ 待前一模組 | 不做喘息計價 |
| 5 | 輔具登記 | Device、評估附件骨架 | ⏳ 待前一模組 | 不做額度核銷 |
| 6 | 評估自評 | QuestionnaireResponse、DocumentReference | ⏳ 待前一模組 | 不寫官方配分 |
| 7 | 床位／入住配置 | Location、BedAssignment | ⏳ 待前一模組 | 不接收費 |
| 8 | 交通安排 | Appointment、Encounter、Transport | ⏳ 待前一模組 | 不做交通給付碼 |
| 9 | 服務排班／預約 | Schedule、Slot、Appointment | ⏳ 待前一模組 | 不做薪資與申報 |
| 10 | 評鑑自評報表 | Measure、DocumentReference | ⏳ 待前一模組 | 不寫官方配分與合格判定 |

## 每模組完成條件

1. 讀取現行 SPEC-BASELINE、MODULE-MATRIX 與模組既有程式。
2. 凍結該模組範圍與不做事項。
3. 後端、前端、權限／租戶隔離、錯誤處理、測試完成。
4. 必要時加上 readback／冪等／去敏證據。
5. 定點測試、lint/typecheck/build、`git diff --check` 通過。
6. 明確 commit，更新 `PROGRESS.md`、`DOC-REGISTRY.md`、模組矩陣狀態。
7. 五模組波次未全部達成以上條件，不得對外宣稱本波完成；可保留內部技術 commit，但必須持續施工至批次驗收。

## 紅線規則

- Batch 7／8 的金額、費率、政府申報、薪資、法定通報暫不列入本十模組波次。
- 敏感藥袋／處方箋原圖不得送 Gemini；OCR 只走本機 worker。
- 前端假健保碼不得寫入正式 FHIR；官方健保碼主檔未命中時 fail-closed。
- 任何模組不得把測試通過誤當成整案完成；大審查留在每模組落版前。
