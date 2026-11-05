# 第一波五模組批次驗收證據索引（2026-11-05 更新）

狀態：`code/test 批次驗收 ready`；**正式部署落版 gate 仍阻擋**於三項部署紅項（Wilson 決策）。
本文件接續並更新 `five-module-batch-acceptance-20261102.md`：關閉其「批次後端整合收據需再綁定」項，
部署紅項維持不變、仍待 Wilson。不宣稱正式部署完成。

## 關閉項：批次後端整合收據已綁定

2026-11-02 版四模組（菜單／倉儲／照顧者支持／輔具登記）的唯一未關閉項為「批次後端整合收據需再綁定」。
本 session 以真 HAPI（隔離測試 stack）補齊端到端整合，並修掉一個真讀寫一致性 bug：

- `a3f66b7` fix(fhir/wave1)：搜尋帶 `Cache-Control: no-cache` 修 read-your-writes（HAPI
  `reuse_cached_search_results_millis`≈60s 回舊快取）＋新增四模組真 HAPI 整合案例。
- `e24f478` test(fhir/wave1)：no-cache header 行為回歸（search/searchAll 帶、read 不帶）＋
  輔具同租戶跨病人隔離單元回歸。
- 本次（整合層）：輔具／照顧者整合測試加入「同租戶另一病人查不到本病人紀錄」逐筆 subject 隔離實證。

### 異質審查（no-cache 行為變更）

- 審查者：Codex（gpt-5.6-luna，read-only）。判定：無 Critical；範圍問題「需 Wilson 決定」。
- Wilson 2026-11-05 拍板：保持全面 no-cache（A）。理由：全部 61 個 search caller 皆為需即時新鮮的
  讀端點，無可容忍 60s 舊資料的報表；dashboard/統計效能風險列觀察，未來以應用層快取＋明確失效處理。
- Codex 測試缺口已補並故意違規實證（移除 no-cache → 轉紅 exit 1）；複驗修正其 M2（照顧者單元早已有
  同款隔離，僅輔具真缺）。

## 五模組狀態

| 模組 | 整合收據（本次綁定） | 既有證據 | 未關閉（部署，Wilson） |
|---|---|---|---|
| Medication | （沿用既有）pharmacist 8/8、OCR 85、Redis 7 E2E 1/1 | 同左 | Redis 5+／BFF TLS／OCR handle |
| 菜單 | 真 HAPI：建→讀回→冪等→本租戶可見→跨租戶不可見 | backend baseline、前端 page tests、build | （同屬部署紅項） |
| 倉儲 | 真 HAPI：建品項→進10出3→餘額7→冪等→跨租戶隔離 | 同上 | （同屬部署紅項） |
| 照顧者支持 | 真 HAPI：綁個案+家屬→讀回→冪等→同租戶跨病人隔離→跨租戶不可見 | 同上 | （同屬部署紅項） |
| 輔具登記 | 真 HAPI：綁個案→讀回→冪等→同租戶跨病人隔離→跨租戶不可見 | 同上 | （同屬部署紅項） |

## 批次共通證據（2026-11-05 新鮮）

- Backend 單元：72 passed / 1 skipped suite、**926 passed / 44 skipped / 0 fail**、tsc=0。
- Backend 真 HAPI 整合：**43 passed / 1 skipped / 0 fail**（1 skip＝$export partition×bulk 已知限制，非失敗）。
- 隔離 stack：iso-hapi（127.0.0.1:18120）＋iso-keycloak（18121，realm ltcsng-test）；純測試、非真人非正式；secret 不入版。
- 工作樹：僅本任務 explicit paths；源碼未於本次驗收變更。

## 紅項與下一個驗收閘（不變，Wilson 決策）

1. 正式部署不得使用 Redis 3；BullMQ 需 Redis 5+。
2. `PHARMACIST_STATUS_URL` 必須在部署 manifest 綁定正式 BFF/TLS/認證設定。
3. 手機／桌面檔案入口必須由本機 OCR agent 產生 handle，不得由瀏覽器偽造。

以上三項為正式部署落版前提，屬 Wilson 部署決策（對應 standing C-02 部署保證）。
code/test 層批次驗收已 ready；三項關閉後才可宣稱正式落版。
