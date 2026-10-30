# Contract A — PLE-Q ⇄ ltcs-ng FHIR 對映介面契約 v1.0（frozen）

> 狀態：**v1.0 FROZEN**（2026-10-30 台北）｜專案：ltcs-ng（FHIR 資源伺服器／主控平台）
> 對方：PLE-Q 體適能評估模組（定位為外部 SMART-on-FHIR App / FHIR client）
> 範圍：**契約 A（PLE-Q ↔ ltcs-ng）兩方**。第三方定位系統**不在本契約**（Contract B 另啟、待 Wilson 開定位 session）。
> 凍結後任何變更一律走 **v1.1 另提**，不動 v1.0。

## 凍結依據（雙邊互記）

| 項目 | 值 |
|---|---|
| Wilson 授權 | 2026-10-30 於 ltcs-ng session 本人明確「凍結 GO」 |
| canonical 介面區塊 sha256 | `403c4046` |
| PLE-Q 側 frozen doc | `PLE-Q repo docs/design/10`，v1.0 frozen；凍結 commit **0102745**（更正 commit 4ad9271） |
| PLE-Q FHIR Adapter | commit **1cdf3cd**（評分→Observation，Codex 異質審查通過） |
| 內容一致性 | PLE-Q doc10 自 05451d8→HEAD 映射逐欄 byte 未變；`403c4046 == 05451d8` 內容；ltcs-ng 側逐條複核**六映射零差異** |
| ltcs-ng 側 frozen commit | （見本檔入庫 commit；回傳 PLE-Q 補記互記） |

## 映射（canonical，六項）

| 指標 | FHIR 承載 | 碼 | 性質 |
|---|---|---|---|
| 30 秒椅子站立次數 chair-stand-30s | Observation valueQuantity（次數） | **LOINC 66247-8**（Active, Qn, 次/30s） | 直綁 |
| 椅立手臂輔助改良版 chair-stand-30s-arms | Observation valueQuantity | **LOINC 93125-3**（Active, Qn） | 直綁 |
| 單腳站/平衡 single-leg-stance | Observation valueQuantity{s} **主承載**（自家碼）＋標協定 | 自家 `ltc-fitness/single-leg-stance`（主）＋ **LOINC 64388-2**（panel/protocol）＋ ConceptMap→ **LOINC 66569-5**（Qn/Time, **TRIAL**；轉 Active 後平滑切主碼） | 自家主＋標協定 |
| 2 分鐘原地抬膝 knee-lift-2min | Observation（左右分計 `component` left/right）＋ ConceptMap | 自家 `ltc-fitness/knee-lift-2min`（查無直接 LOINC） | 自家碼 |
| 動作品質 movement-quality | Observation `valueInteger` 0–100 | 自家 `ltc-fitness/movement-quality` | 自家碼 |
| 自家 CodeSystem | — | `system = https://fhir.ltcs-ng.tw/CodeSystem/ltc-fitness` | — |

## 共同約束

- `category = activity | exam`（**非 vital-signs**）；查詢以專屬 code/category 精確過濾，**不與 36 量表（ASSESSMENT_SYSTEM）互撈**。
- `subject = Patient`；租戶由伺服器端 `_security` 標籤（server-stamped）。
- **去識別**：影像不出機，只送去識別數值（PLE-Q 端 MediaPipe Pose Lite 本地 + IMU）。
- **不寫 Condition**。

## 邊界與待辦（非本契約凍結內容，記錄備查）

- 「外部 App 持 token 安全讀寫」前提——ltcs-ng 的 SMART/OIDC 授權伺服器、`.well-known/smart-configuration`、JWKS、外部 client 註冊、SMART launch 取 patient context、分項 Consent——**尚未建置**（L 級，屬 Wilson 紅線，見 `docs/INTENT-DRAFT-authz-server-consent-20261030.md`）。
- 在授權大門開通前，PoC 僅走受控的本機/測試 token 或 FHIR Observation Bundle 檔案交換。
- 定位系統（第三方）走 **Contract B** 三方對齊，另啟。

## 變更控制

v1.0 凍結。任何欄位、碼、承載或約束變更 → 開 **v1.1** 提案、雙邊重新對齊與互記，不得就地改動 v1.0。
