# Batch9 組1（照護品質報表 Measure/MeasureReport）— Codex 非作者複審證據（存 repo）

> worker-g(Lane-G) 存於 packages/fhir-ig/evidence/。原始輸出：Lane-G scratchpad codex-review-laneG-b9(-r2/-r3).out.txt。
> 狀態＝**Codex R3(最終輪)通過（0 Critical/0 Major/0 Minor）**；待控制中樞獨立複跑升綠。

## 交付物（2 profile + 1 vendor 碼表，packages/fhir-ig/）
- `LtcsQualityMeasure`(Measure，定義型)：name(1..1)、status(R4 publication-status)、topic 綁 QualityIndicator(extensible)；care-setting+tenant。
- `LtcsQualityMeasureReport`(MeasureReport)：status(measurereport-status)、type(measurereport-type)、measure(1..1，**canonical targetProfile→LtcsQualityMeasure**)、subject→LtcsPatient(0..1)、period(1..1)、group.measureScore；care-setting+tenant。
- `QualityIndicator` vendor CS/VS：**8 個內容雜湊碼**(QualityIndicator-<8hex>，非序號)：ADL改善率/跌倒發生率/用藥依從率/營養達標率/床位使用率/壓力性損傷發生率/身體約束使用率/服務到位率。vendor PoC、官方 LTC 品質指標碼=殘留不捏造。
- care-setting/tenant context 加入 Measure/MeasureReport。計數：CS 37→38、VS 43→44、clinical 60→62、vendor 6→7。

## 三輪 Codex 複審（QF-06/QF-20）
- **R1 退修**：1 Major(MeasureReport.measure canonical targetProfile 未真鎖，任何非空 URL 皆過)+3 Minor(8碼未測真鎖、「皆可計算」過度宣稱、generateClinical 檔頭停 Batch5)。
- **R2 退修**：1 Major(referenceTargetType 主機名誤判 https://Measure/m1 漏放行)+1 Minor(8碼測試用 deriveConcept 共用函式)。
- **R3 通過**：0 Critical/0 Major/0 Minor。Codex 另用 PowerShell/.NET SHA-256 獨立重算 8/8 相符、隔離影子副本跑完整 build exit0、四側 allow/deny/dependency/mutation 全過、紅線掃描無金額/給付/申報。

## 關鍵修法
- 新增 ProfileSpec.canonicalTargets + buildClinicalProfile 產出 `type:[{code:"canonical",targetProfile:[LtcsQualityMeasure]}]`；smoke measure 檢查 referenceTargetType()==="Measure"(剝 scheme://authority 再取 Type/id 路徑尾，擋 host=Measure/profile URL/Patient URL)。
- 8碼真鎖改**獨立 createHash("sha256")(QualityIndicator|display)前8 ＋ 8 筆固定預期碼**雙鎖(不依賴 deriveConcept)。
- 用詞軟化：「預計可基於已建模型計算；公式/分子分母/population criteria、資料充分性為殘留」。

## 本機新鮮證據（Lane-G 實跑；R2 修後）
- tsc 0／build 0／validate 0 問題 unpaired=0（38 CS+44 VS+6 Basic+54 Extension+73 clinical(62 profile+11 ext)+28 SearchParameter+4 ConceptMap）／selftest 全 BLOCKED+3 陰性 CLEAN／term ALL PASS（QualityMeasure allow+3 deny、QualityMeasureReport allow+多 deny 含 measure 型別/host-confusion、8碼雙鎖、真 mutation）。

## 紅線守住（統計 vs 申報）
- Batch9 element path 無 Claim/金額/給付/申報/government submission；group.measureScore 為統計 Quantity。profile description 明載「純統計、不涉申報/請款」。Batch7 申報仍待 Wilson 授權(未開工)。

## 殘留
- 🔴 官方 LTC 品質指標碼、Measure 公式/分子分母/population criteria＝殘留(待 Wilson/官方，不捏造)。
- 🔴 官方 HL7 validator L2 完整驗證待容器 java（Lane-I image）。
- 🟠 canonical 完整 resolution(urn:uuid/urn:oid 等非 Type/id URI)＝L2 職責；smoke 對這類 fail-closed(依 VERIFY.md L1/L2 邊界)。
- 🟠 環境殘留(非產物、非 worker-g scope)：Codex 複審影子測試在 Windows TEMP 留失效 junction `C:\Users\Administrator\AppData\Local\Temp\ltcs-ng-b9-review-85fe90dbe0ae44bca236873b2eba22a5`，專案外、不影響產物；待 Windows 掛載環境恢復由具權者清理(QF-15：不自動清)。
