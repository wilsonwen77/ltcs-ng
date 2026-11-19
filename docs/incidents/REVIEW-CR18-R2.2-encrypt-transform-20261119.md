# CR-18 Round 2.2（encrypt/decrypt/mask transform）集中對抗審記錄｜判定：退修

- **日期**：2026-11-19（台北）
- **被審**：commit `af19d36`，`backend/src/deid/encrypt-transform.service.ts`＋`backend/test/encrypt-transform.spec.ts`
- **方式**：控制者親複驗（tsc0、jest pii-unmask+encrypt-transform 27/27）＋控制者讀碼先標 2 隱患＋同廠牌子代理紅隊對抗審（QF-18 高風險執行點；Codex 待修＝異質審債）＋控制者逐條獨立複現。
- **判定**：**退修**。F1 為 Critical，單獨即構成退修（匯出去識別對明文欄位 fail-open）。
- **註**：密碼學地基 field-crypto.service.ts（AES-256-GCM 信封、fail-closed、HKDF 域分離、GCM 竄改即拋）對抗審確認紮實、非缺陷源。缺陷集中在 transform 層的**信任邊界與遮罩前提**。

## 發現（QF-14：採納前已逐條用碼獨立複現，全成立）
| 編號 | 嚴重度 | 項目 | file:line | 複現 |
|---|---|---|---|---|
| F1 | 🔴 Critical | maskResourcePii 只遮 isEncrypted 欄位→明文 policy 欄位匯出漏明文（加密旗標關/漏接線/存量未加密） | :102-109（:106 skip）+:113 | ✅ |
| F2 | 🟠 Major | setPlain/setMask 就地 `delete ext.extension`→在持久化實體上呼叫會毀密文信封/回寫明文 | :151-159（三方法皆就地 mutate） | ✅ |
| F3 | 🟠 Major | FieldAuthorizer 只給 field、不帶所屬住民→Bundle 內一個 authorizer 把全住民同欄位一起解密（跨住民 unmask） | :66,:87-99 | ✅ |
| F4 | 🟠 Major | `if(authorize)` 僅 falsy 才遮；authorize 擲例外→兩分支皆不走、非 fail-closed；迴圈中途拋→前段已 setPlain 留半解密明文 | :92-97,:89 | ✅ |
| F5 | 🟠 Major | isEncrypted 僅結構判定（無 valueString＋子 ext 含 ciphertext/alg）→偽造假信封使 encrypt skip、未真加密內容落地 | :112-118,:80 | ✅ |
| F6 | 🟡 Minor | collectExtensions 命中後仍遞迴子樹、無 cycle/深度守衛 | :175-191 | ✅ |
| F7 | 🟠 Major | 10 測無替身塌縮但漏覆蓋最危險路徑（F1 明文遮罩/F4 擲例外/F5 偽造/F3 多住民/iv・authTag 竄改皆未測） | spec | ✅ |

## 處置路由
**A. R2.2 內修（Lane-G，encrypt-transform.service.ts＋補測）**：F1（命中即遮、不以加密為前提）、F3（authorizer 升級攜帶 ownerResource；collectExtensions 帶出所屬資源）、F4（authorize 包總函式＋先判定後套用）、F6（命中不再深遞迴＋WeakSet/深度守衛）、F7（補 4 類否定測）。

**B. R2.3 ingest 修（Lane-G，write-pipeline）**：F5（ingest 只信服務自產信封、客端複合形→400 剝除拒絕；可加 keyId/base64/長度校驗）。

**C. 控制者接線不變式（我域，回應對抗審 5 條）**：①匯出遮罩不以已加密為前提 ②讀/匯出一律 deep clone（防 F2 毀損/回寫，主責在我）③授權逐住民（接線逐資源綁 patient）④authorize 永不擲例外 ⑤ingest 清洗。

> 子代理對抗審為獨立產出，控制者已逐條用碼複現後採納；全程唯讀未改原始碼。R2.1 退修（0b08b64）另記於 REVIEW-CR18-R2.1，已最終收下。
