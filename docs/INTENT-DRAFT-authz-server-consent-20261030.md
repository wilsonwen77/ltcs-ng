# INTENT-SPEC 草案（L 級）：ltcs-ng 授權伺服器 + Consent（外部模組上線前置）

> 🔒 位置：`D:\life\ltcs-ng\docs\INTENT-DRAFT-authz-server-consent-20261030.md`
> 📌 類型：**規劃/施工意圖草案（DRAFT，未凍結）**｜產出：2026-10-30 台北｜專案：ltcs-ng
> 🔴 **狀態：待 Wilson 紅線審核才可凍結**。本檔**不是** `.claude/intent/ACTIVE.md`、**不授權任何施工**。寫入 ACTIVE 之前，不得據此動程式/schema/授權設定。
> 🧭 依據：`docs/research/PLEQ-FEDERATION-REVERSE-RESEARCH-20261030.md` 子題 1/3/6；`ADR-002-授權架構.md`；`SPEC-BASELINE.md`。
> 🎯 對應北極星：「能互通、合規、資安升級（SMART on FHIR v2/break-glass）」——此為 PLE-Q 及任何外部 SMART App 安全上線的**唯一阻擋點**。

---

## 一、為何需要（問題陳述）
反向研究確認：ltcs-ng 的 FHIR 讀寫、SMART v2 scope、多租戶逐物件 fail-closed、patient-scope 綁定**都已成熟並通過越權攻防**；但**「授權入口」四件＋Consent 全未建**：
1. OAuth2/OIDC 授權伺服器（/authorize + token 簽發）
2. `.well-known/smart-configuration` + JWKS 公鑰端點（現僅 HS256 PoC，`smart-token.service.ts:44`）
3. 外部客戶端註冊（client_id / redirect_uri / jwks_uri 白名單校驗）
4. SMART App launch（解析 tenant + patient context）
5. 分項 Consent 服務（家屬代理/揭露同意，`ADR-002:11` 待辦）

缺這五項，外部模組（PLE-Q）無法以標準 SMART 流程安全取得 token、無法取得 patient context、無同意把關——為了趕接而放寬（開 HS256 對外/裸露 HAPI 埠/發 user·system token）＝踩紅線。

## 二、一句話目標（Goal）
讓外部 SMART-on-FHIR App 能以**標準 OAuth2/OIDC + SMART v2 流程、經分項 Consent 把關**，安全取得最小權限 patient-scope token 並讀寫本租戶指定住民的 FHIR 資料。

## 三、可執行驗收（Acceptance，草案）
1. **Discovery**：`GET /.well-known/smart-configuration` 回傳合規文件（authorization_endpoint/token_endpoint/jwks_uri/scopes_supported/capabilities）。
2. **JWKS/RS256**：token 改 RS256/ES\*，公鑰經 JWKS 端點輪替；非本機環境可正常啟動（解除 `smart-token.service.ts:28-45` 的「拒啟」）。
3. **客戶端註冊**：未註冊 client_id / redirect_uri 不符 / aud 不符 → 403；僅白名單客戶端可換 token。
4. **SMART launch**：App 經 launch 取得綁定的 tenant + patient，token `patient` claim 正確。
5. **Consent 閘**：無有效 Consent 的住民資料讀寫 → 拒（新增拒絕碼）；撤回同意即時生效；家屬代理同意可運作。
6. **攻防回歸**：既有 A/B 跨租戶 deny 矩陣 + patient-scope deny 全綠；外部客戶端納入同一矩陣；system/\* 對外簽發全拒。
7. **埠收斂/TLS**：HAPI 直連埠收斂、全程 TLS；dev-token 仍僅 loopback+dev。

## 四、非目標（Non-goals）
- 不在本意圖內改既有租戶/patient 逐物件 enforce 邏輯（已成熟、只接新入口）。
- 不做 PLE-Q 端程式（屬 PLE-Q 專案）。
- 不做體適能 code/profile 落地（另批、見研究子題 2）。
- 不做申報/金流/薪資（各自獨立 L 級）。

## 五、停止條件（Stop）
- 任一攻防回歸出現跨租戶/跨病人可見 → 立即停、回報。
- Consent 撤回未即時生效 → 停。
- 需放寬任何既有 fail-closed 才能過 → 停、回報 Wilson（不得為通過而放寬判準）。

## 六、風險與分級
- **L 級（安全邊界 + 對外介接）**：須完整 manifest、備份、allow/deny/dependency/mutation、異質複審、final gate、Wilson 逐案紅線確認。
- 高風險邊界：token 簽發金鑰管理、客戶端註冊信任、Consent 法遵（個資法/分項同意）。

## 七、擬定 Exact targets（待凍結時精確化，草案範圍）
- `backend/src/auth/`（新增 OAuth/OIDC 授權伺服器、discovery、JWKS、客戶端註冊；RS256 改造）
- `backend/src/consent/`（新模組：Consent 服務 + 讀寫閘）
- `infra/`（HAPI SMART/interceptor、埠收斂、TLS）——屬 infra L、須備份+重啟+重驗
- 攻防測試矩陣擴充（外部客戶端案例）
> ⚠️ 以上為**草案範圍**，凍結時須逐一列檔並確認單一寫入者，不得先行開工。

## 八、建議切法（降風險、可分子里程碑）
M1 Discovery + JWKS + RS256（解除拒啟）→ M2 客戶端註冊 + SMART launch → M3 Consent 服務 + 讀寫閘 → M4 攻防回歸 + 埠收斂/TLS。每里程碑一次異質複審。

---

📝 **白話摘要**：這份是「要蓋 ltcs-ng 授權大門＋同意書」的施工計畫**草案**，還沒生效、等你紅線拍板。內容是：把發 token 的 OAuth 伺服器、公鑰驗證、外部 App 註冊、SMART 登入取病人、分項同意這五件補起來，並附可驗收的標準和停止條件。這是 PLE-Q（及任何外部模組）能安全上線的唯一前置，屬最高風險 L 級，一定要你逐案確認才開工。
