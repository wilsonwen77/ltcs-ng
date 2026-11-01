# 第一波五模組批次驗收證據索引

狀態：`partial`，不可宣稱整批完成。

| 模組 | 程式範圍 | 已驗證證據 | 未關閉項目 |
|---|---|---|---|
| Medication | pharmacist workbench、CSV、紙本 intake、OCR、MedicationStatement | backend pharmacist 8/8；frontend 全量回歸；OCR worker 85 passed；Redis 7＋HTTP BFF E2E 1/1 | 正式部署 Redis 需 >=5；正式 BFF URL/TLS；實機入口 |
| 菜單 | Menu API／頁面 | backend baseline tests；前端 menu/inventory page tests；frontend build | 批次後端整合收據需再綁定 |
| 倉儲 | Inventory API／頁面 | backend baseline tests；前端 menu/inventory page tests；frontend build | 批次後端整合收據需再綁定 |
| 照顧者支持 | RelatedPerson 綁定、支持 Observation、個案頁 | backend baseline tests；frontend API/page tests；全量回歸 | 批次後端整合收據需再綁定 |
| 輔具登記 | Basic registration、狀態／資產欄位、個案頁 | backend baseline tests；frontend API/page tests；全量回歸 | 批次後端整合收據需再綁定 |

## 批次共通證據

- Frontend：53 test files／522 tests、typecheck、production build 通過。
- Backend：build、lint 通過；pharmacist-workbench 8/8 通過。
- OCR worker：18 test files／85 passed／3 skipped、typecheck 通過；skipped 不計入通過。
- 真 Redis：隔離 Redis 7＋BullMQ＋HTTP BFF receiver E2E 1/1 通過。
- 工作樹：最後檢查乾淨。

## 紅項與下一個驗收閘

補充回歸（2026-11-02 05:20）：manifest-local smoke verifier 已於 QF ROOT 重新執行，五模組關鍵檔、OCR 隱私接線與 compose status binding 15/15 通過；此證據不取代正式部署驗收。

1. 正式部署不得使用 Redis 3；BullMQ 需 Redis 5+。
2. `PHARMACIST_STATUS_URL` 必須在部署 manifest 綁定正式 BFF/TLS/認證設定。
3. 手機／桌面檔案入口必須由本機 OCR agent 產生 handle，不得由瀏覽器偽造。
4. 以上三項關閉後，才可重跑五模組整批後端整合與正式落版 gate。
