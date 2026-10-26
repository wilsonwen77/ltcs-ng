# Batch9 組2（營運報表 Measure/MeasureReport）— Codex 非作者複審證據（存 repo）

> 狀態＝**Codex R1 通過（0 Critical/0 Major，2 Minor 已修）**；待控制中樞獨立複跑升綠＋官方 L2 64/64。

## 交付物（packages/fhir-ig/）
- `LtcsOperationalMeasure`(Measure)：name/status(publication-status)/topic 綁 OperationalIndicator(extensible)；care-setting+tenant。
- `LtcsOperationalMeasureReport`(MeasureReport)：status(measurereport-status)/type(measurereport-type)/measure(canonical targetProfile→LtcsOperationalMeasure)/subject→LtcsPatient(0..1)/period(1..1)/group.measureScore(Quantity)；care-setting+tenant。
- `OperationalIndicator` vendor CS/VS：**7 內容雜湊碼**(服務量/訪視量/督導業績/出勤排班/個案異動/超額/疫苗統計；床位使用率不重複已在組1)。vendor PoC、官方碼殘留不捏造。
- 驗證器參數化共用組1 R3 已通過 core(measureCore/measureReportCore)；組1 無回歸。計數 CS 38→39/VS 44→45/clinical 62→64/vendor 7→8。

## Codex R1 複審（QF-06）
- **通過**，無阻擋。2 Minor：(1)7碼測試缺集合唯一性(validate.ts DUPLICATE_CODE 另補擋故非 Major)；(2)generateClinical 檔頭未提組2。
- Codex 另：PowerShell/.NET 獨立重算 7 碼全符固定預期、組1 Quality 回歸全過、紅線掃描無 Money/Claim/給付/申報/薪資、measureScore 為 Quantity 無 currency。

## 2 Minor 修（worker-g，Codex 明示記帳後修、不需 Wilson/不需新輪）
- QI/OI 雜湊測試加 `Set` 唯一性＋expected key 數檢查(防重複)；generateClinical 檔頭補組2 營運/OperationalIndicator。自驗 tsc0/build0/term ALL PASS。

## 本機新鮮證據（Minor 修後）
- tsc 0／build 0／validate 0 問題 unpaired=0（39 CS+45 VS+6 Basic+54 Extension+75 clinical(64 profile+11 ext)+28 SearchParameter+4 ConceptMap）／selftest 全 BLOCKED+3 陰性 CLEAN／term ALL PASS（Operational allow/deny+7碼唯一性固定預期鎖+真 mutation；組1 無回歸）。

## 紅線守住
- 營運兩 profile 無 Money/Claim/給付/申報/請款/薪資；measureScore=人次/量 Quantity 無 currency。Batch7/8 紅線待 Wilson 未碰。

## 殘留
- 🔴 官方 LTC 營運指標碼/公式＝殘留不捏造。
- 🔴 官方 L2：現有證據 62/62；組2 兩張待控制中樞補跑官方 validator 64/64 確認仍 0 errors。
- 🔴 Batch7/8 申報/薪資＝紅線待 Wilson。
