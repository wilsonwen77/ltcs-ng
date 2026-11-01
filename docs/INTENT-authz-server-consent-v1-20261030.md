# INTENT-SPEC v1（可凍結候選，L 級）：ltcs-ng 授權伺服器 + Consent

> 🔒 位置：`D:\life\ltcs-ng\docs\INTENT-authz-server-consent-v1-20261030.md`
> 📌 類型：**施工意圖 v1（freeze-ready 候選，DRAFT）**｜產出：2026-10-30 台北
> 🔴 **狀態：尚未凍結**。本檔**不是** `.claude/intent/ACTIVE.md`、**不授權任何施工**。凍結＝由 Wilson 當面確認授權鏈後，循正式途徑落成 `.claude/intent/ACTIVE.md`；在那之前不得動程式/schema/授權設定。
> 🧭 前身：`docs/INTENT-DRAFT-authz-server-consent-20261030.md`（草案）；補齊控制中樞複核的 4 缺口成本版。
> 🤝 複核：控制中樞 [0971d7] 逐條確認 4 缺口成立並支持補齊（2026-10-30）。

---

## 0. 意圖授權欄位（QF-04／kernel 硬欄位）
| 欄位 | 值 |
|---|---|
| projectId | `ltcs-ng` |
| canonicalRoot | `D:/life/ltcs-ng` |
| taskId | `ltcs-ng-authz-gateway-consent-20261030`（**新開；凍結時確認唯一**） |
| owner | **待 Wilson 指派**（本反向研究 lane 或控制中樞；單一負責控制者） |
| intentMode | standard（非 program-envelope） |
| expiry | **待 Wilson 設定**（建議 2026-12-31 或自凍結起 60 天，屆期需重審） |
| 風險 | **L**（安全邊界＋對外介接＋Consent 法遵） |
| baselineCommit | `7b0c9232eedeeb0b6ee864207041c61e812058a7`（AGENTS.md 記錄；施工前以 verify-repository-durability 複核） |

## 1. 一句話目標（Goal）
讓外部 SMART-on-FHIR App 能以**標準 OAuth2/OIDC + SMART v2 流程、經分項 Consent 把關**，安全取得最小權限 patient-scope token 並讀寫本租戶指定住民的 FHIR 資料。

## 2. 可執行驗收（Acceptance，可測化）
1. **Discovery**：`GET /.well-known/smart-configuration` 回 200＋JSON 含欄位：`authorization_endpoint`、`token_endpoint`、`jwks_uri`、`scopes_supported`（含 `patient/Observation.crs` 等）、`response_types_supported`、`capabilities`（含 `launch-standalone`、`client-confidential-asymmetric`）、`code_challenge_methods_supported`（含 `S256`）。缺任一必填欄 → 測試 FAIL。
2. **JWKS/RS256**〔🟡 前提：待 Wilson 確認 RS256 架構，見 §3〕：token 簽發改 RS256/ES\*，公鑰經 `jwks_uri` 提供並可輪替；驗證端接 JWKS（取代 HS256）；非本機環境可正常啟動（受控解除 `smart-token.service.ts:28-45` 拒啟，僅在 RS256+JWKS 佈建後）。
3. **客戶端註冊**：未註冊 client_id → 403；redirect_uri 不在白名單 → 403；aud 不符 → 403；僅白名單 confidential client（asymmetric）可換 token。故意違規各一，皆被擋（非零 exit＋穩定錯誤碼）。
4. **SMART launch（Auth Code + PKCE）**：standalone launch 走授權碼＋PKCE(S256)，換得的 token `tenant`＋`patient` claim 正確綁定；少 PKCE / code 重放 → 拒。
5. **Consent 閘**：無有效 `Consent` 的住民資料讀寫 → 拒，新增拒絕碼 **`LTCS-CONSENT-403-NO-CONSENT`**（比照既有 `AuthzCode` 命名慣例，`common/authz-error.ts`）；撤回同意後下一請求即時生效拒絕；家屬代理（RelatedPerson）同意可運作。故意違規被擋實證。
6. **攻防回歸**：既有 A/B 跨租戶 deny 矩陣＋patient-scope deny 全綠；外部白名單客戶端納入同一矩陣；`system/*` 對外簽發全拒；**現有全量後端回歸綠**（基準＝主控 2026-10-30 實測 **608 passed / 45 套件 / 1 skipped**〔HAPI 整合需實機〕；**不得減少 passed、不得新增 skip**。施工時以當下實測全量為準，不沿用舊數字）。
7. **埠收斂/TLS**：HAPI 直連埠（8081）不再無認證對外；外部面全程 TLS；`dev-token` 仍僅 loopback+dev（`dev-token.controller.ts` 現況不得放寬）。

## 3. RS256 前提（🟡 待 Wilson 單獨確認）
驗收 #2 內含「HS256 → RS256/ES\*＋JWKS」，屬安全架構北極星決定。**本意圖若經 Wilson「確認完整即凍」概括放行，視為同時放行 §2 的 RS256 方向**；Wilson 若不願一併放行，請喊停、把 §2 降為獨立里程碑待後續單獨拍板。凍結紀錄須標明此前提之處置（概括放行 or 待拍板）。

## 4. 非目標（Non-goals）
- 不改既有租戶/patient 逐物件 enforce 邏輯（`tenant-authz.service.ts`、`fhir.controller.ts` 現況只接新入口、不動）。
- 不做 PLE-Q 端程式（屬 PLE-Q 專案）。
- 不做體適能 code/profile 落地（另批）。
- 不做申報/金流/薪資/eMAR（各自獨立 L 級）。
- 不改既有 CodeSystem/ValueSet/IG lock。

## 5. 停止條件（Stop）
- 任一攻防回歸出現跨租戶/跨病人可見 → 立即停、回報 Wilson。
- Consent 撤回未即時生效 → 停。
- 需放寬任何既有 fail-closed 才能過 → 停、回報（不得為通過而放寬判準）。
- Exact targets 外、或碰 §4 非目標檔 → 停。
- qf-config-guard/Intent Gate/writer lock 擋 → 停、回報，不繞 shell。

## 6. Exact targets（逐檔＋單一寫入者；凍結時最終確認）
> 原則：最小編碼、只新增授權入口層，**不碰** §4 列的既有 enforce 檔。所有 target 單一寫入者＝本 taskId owner。

**backend/src/auth/（新增授權伺服器入口；writer=owner）**
- `backend/src/auth/oauth/discovery.controller.ts`（新）— `.well-known/smart-configuration`
- `backend/src/auth/oauth/authorize.controller.ts`（新）— `/authorize`（Auth Code + PKCE）
- `backend/src/auth/oauth/token.controller.ts`（新）— `/token` 簽發
- `backend/src/auth/oauth/jwks.controller.ts`（新）— `jwks_uri` 公鑰
- `backend/src/auth/oauth/client-registry.ts`（新）— 外部 client 白名單校驗
- `backend/src/auth/oauth/keys.service.ts`（新）— RS256/ES\* 金鑰管理（🟡 依 §3）
- `backend/src/auth/smart-token.service.ts`（**改**）— 加 RS256/JWKS 驗證路徑（§2，受 §3 前提）
- `backend/src/auth/launch.controller.ts`（新）— SMART standalone launch、tenant+patient context 解析

**backend/src/consent/（新模組；writer=owner）**
- `backend/src/consent/consent.module.ts`、`consent.service.ts`、`consent.guard.ts`（新）— Consent 讀寫閘
- `backend/src/common/authz-error.ts`（**改**）— 加 `LTCS-CONSENT-403-NO-CONSENT` 等碼

**infra/（L infra；writer=owner，須備份+重啟+重驗、不影響同機容器）**
- `infra/`（HAPI SMART/interceptor 設定、8081 埠收斂、TLS）— 🟠 **infra 子範圍目前為目錄層；M4 開工前再精確化確切檔名＋備份/重啟計畫**；凍結紀錄須標明「infra 子範圍 M4 前精確化」（backend/consent 已逐檔，infra 因屬 M4 最後里程碑可容此遞延，但不得跳過精確化）

**測試（writer=owner）**
- 攻防矩陣擴充（外部客戶端案例）、Consent deny、discovery/JWKS/launch 單元＋整合測試

> ⚠️ 以上為 v1 擬定；凍結瞬間須與現有檔實況對照、確認無第二寫入者、無碰非目標檔。

## 7. 切法（里程碑，每里程碑一次異質複審）
- **M1** Discovery + JWKS + RS256（🟡 §3 前提）→ 解除拒啟
- **M2** 客戶端註冊 + SMART launch（Auth Code+PKCE）
- **M3** Consent 服務 + 讀寫閘（含拒絕碼）
- **M4** 攻防回歸 + 埠收斂/TLS + 50 測試回歸

## 8. 凍結前置檢查清單（freeze checklist）
- [ ] Wilson **當面確認**授權鏈（下放凍結權）＋ §3 RS256 處置（概括放行 or 待拍板）
- [ ] owner 指派、taskId 確認唯一、expiry 設定
- [ ] Exact targets 與現有檔對照無衝突、單一寫入者
- [ ] `verify-repository-durability.mjs --phase preflight` 綠
- [ ] 循正式途徑落 `.claude/intent/ACTIVE.md`（遇 guard 擋則回報、不繞 shell）

---

📝 **白話摘要**：這是把授權大門施工計畫從「草案」補成「可凍結 v1」——補上了主控指出的 4 個洞：①要改哪些檔、誰寫，列到檔了 ②補上專案/任務 ID/到期日這些授權必填欄 ③RS256 標成「要 Wilson 另外點頭」的前提、不讓它偷偷生效 ④驗收寫得更能測（discovery 欄位、Consent 拒絕碼名）。但這份**還是文件、還沒生效**；真正「凍結」要你當面對我點頭、我才循正式途徑落到 `.claude/`，不會自己偷寫、不繞閘。
