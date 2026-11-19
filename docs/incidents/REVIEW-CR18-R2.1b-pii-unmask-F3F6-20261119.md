# CR-18 R2.1b（F3 禁自派＋F6 服務關係）集中對抗審記錄｜判定：退修

- **日期**：2026-11-19（台北）
- **被審**：commit `a70384d`，`backend/src/deid/pii-unmask.service.ts`＋`backend/test/pii-unmask.spec.ts`
- **方式**：控制者讀 diff 核對＋同廠牌子代理紅隊對抗審（QF-18 authz 核心、PII 最敏感 L 邊界；Codex 待修＝異質審債）＋控制者逐條用碼複現。
- **判定**：**退修**。3 個 Major 皆在「誰能看身分證」的 L 邊界、皆小改可修。三過閘主幹與 F1 修復未回歸、租戶隔離（assignment＋careRelationship 兩層）成立。

## 發現（QF-14：採納前已逐條用碼複現）
| 編號 | 嚴重 | 項目 | file:line | 複現 |
|---|---|---|---|---|
| M1 | 🔴 Major | F3 自派守門 `adminCtx.subject && …` 短路；requireAdmin 接受 system 層→**system/無 sub token 自派繞過 SoD**，且 audit who='' 不可歸屬 | assign F3 guard＋requireAdmin(user\|system) | ✅ |
| M2 | 🔴 Major | linkServiceRelationship/unlink 只收字串、無 requireAdmin/無同租戶/無稽核＝F6 授予面裸露（接線後成提權面） | link/unlink 定義 | ✅ |
| M3 | 🔴 Major | assign/revoke 各 deny（not-admin/cross-tenant/空/自派）throw 皆在 audit 前→**被擋提權企圖零留痕**（違 QF-08） | assign/revoke throw 序 | ✅ |
| Minor-4 | 🟡 | F3 僅精確字串比對、無正規化/身分映射（一人兩帳號/pairwise 共謀＝SoD 本質限制） | F3 比對 | ✅ |
| Minor-5 | 🟡 | patient-scope 分支略過 F6＝安全性寄生於 launch token 簽發強度（by design） | decide patient 分支 | ✅ |
| Minor-6 | 🟡 | 不驗 target patient 屬本租戶（倚賴 tenant-authz seam；careRelationship 已隔離租戶） | decide | ✅ |
| Nit-7 | ⚪ | 測試漏覆蓋 M1 繞過/M2·M3 稽核/unlink 轉拒/patient 空字串/混合 scope | spec | ✅ |

## 處置路由
**A. R2.1b 內修（Lane-G，pii-unmask.service.ts＋補測）**：
- M1：assign/revoke 強制 adminCtx.subject 非空（缺→403）、system 層不得自助指派；補測無 sub/system 指派被擋。
- M2：link/unlink 收 SmartContext＋requireAdmin＋同租戶＋稽核（新增 relationship-link/unlink 事件）；補測非管理人/跨租戶 link 擋、unlink 後轉拒。
- M3：各 deny throw 前寫 assign-deny/revoke-deny 稽核（含 reason）；補測。
**B. 殘留（收據，本輪不碼）**：Minor-4/5/6（SoD 正規化、patient-scope 寄生 launch、patient 租戶歸屬倚賴 tenant-authz）、Nit-7 補測。

## 安全確認（非漏洞）
- 三過閘主幹（指派/租戶/住民）、F1（patient-scope undefined fail-closed）未回歸；assignment 與 careRelationship 兩層租戶隔離在記憶體模型內成立（A 關係不在 B 生效）；fail-closed 方向正確（唯 M1 的 subject 短路例外）。

> 子代理對抗審為獨立產出，控制者逐條用碼複現後採納；全程唯讀未改原始碼。R1/R2.1/R2.2/R2.3＋baseline-4 已收下/提交。
