# 🔴 紅線決策包：ValueSet 載入 HAPI（整合退修 #3）— 待 Wilson 拍板

> 產出 2026-10-28 台北｜控制中樞｜性質：紅線決策（不施工、僅分析＋選項）
> 關聯：Codex 整合審 #3；北極星「好用便利真實服務」

## 一句話問題
藥品 profile 的 ValueSet 綁定（`ValueSet-NHIDrugCode`、`ValueSet-MedicationCode`）目前**只有檔案**（IG output 有產），**沒載進 HAPI**；載入器只載了 CodeSystem。因此部署期 HAPI 解不出這些 ValueSet 綁定——Codex 列為整合未閉合 Major。**實際把 ValueSet 寫進現行 HAPI＝「切現行載碼表」＝你定的紅線。**

## 現況（實測）
- 載入器 `terminology-loader`：只 PUT `CodeSystem/ltcs-NHIDrugCode`（`loader.mjs:154`），**未**載任何 ValueSet。
- IG 已產 `output/ValueSet-NHIDrugCode.json`、`ValueSet-MedicationCode.json`（內容已修正：不釘空殼版號）。
- 載入器服務在 compose 預設**關**（profile `terminology-load` 才啟）；**目前沒有任何東西載進現行 HAPI**。

## 為什麼是紅線
- 寫 ValueSet 進 DEFAULT/global＝變更現行 HAPI 的術語資產，和「切載碼表」同一類不可逆對外狀態變更。
- 需要專用 `terminology-admin` 憑證、變更窗、備份與回復點——都屬你保留的授權。

## 選項（給你拍板）

**選項 1（推薦）：延伸載入器涵蓋 ValueSet，但維持 dormant、等你開窗才跑**
- 做什麼：把載入器從「只載 CodeSystem」擴成「CodeSystem＋兩個 ValueSet」，沿用既有 fail-closed＋樂觀鎖＋SHA 綁定＋回滾；**預設仍關**，不自動對現行 HAPI 跑。
- 風險：低（只是把 dormant 工具補齊；實際載入仍要你授權＋開窗）。
- 之後：你排變更窗＋給憑證時，一次把 CodeSystem＋ValueSet 都載好，Codex #3 即閉合。
- 要你授權的只是「**寫這段 dormant 程式**」，不是「現在載入」。

**選項 2：先不動，#3 記為「待部署窗」殘留**
- 做什麼：承認 ValueSet 綁定在真部署前不解析，列為已知殘留；等整個系統要上線前再一起處理。
- 風險：Codex #3 一直掛著；但因全子系統未上線，無實際影響。

**選項 3：改用 CodeSystem 直接綁定、不走 ValueSet（規格變更）**
- 做什麼：profile 的綁定從 ValueSet 改指 CodeSystem（若 FHIR 語意允許）。
- 風險：動規格與 IG 結構，牽連較廣，不建議為此單點改架構。

## 控制中樞建議
**選項 1**：先寫好 dormant 的 ValueSet 載入（非紅線施工），把「實際載入現行 HAPI」留給你開窗授權。這樣 #3 的「程式缺口」先補上、「紅線動作」仍在你手上。

## 需要你回覆
- 准選項 1（我寫 dormant ValueSet 載入，不碰現行 HAPI）／選項 2（記殘留先不動）／選項 3（改綁定）？
- 若將來要實際載入：另需你給變更窗＋`terminology-admin` 憑證＋備份確認（屆時再確認）。
