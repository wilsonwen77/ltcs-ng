# NG0 詳細盤點表（Part A）— 長照 ltcs-ng 控制中樞

> 家族四方標準工作格式（GOV0 匯整用）。與 `docs/FAMILY-HANDOVER-ltcs-ng-NG0.md`（接手導覽）用途不同：本檔是四方治理自我盤點。
> NG0 自我維護，關鍵變更後通知 GOV0 更新匯整版。
> 版本：v1｜建立：2026-11-09 台北｜維護：NG0 控制中樞
> 證據基準：repo `D:/life/ltcs-ng`、baseline commit `7b0c9232`、HEAD `d52bc88`（本檔建立時）。
> 誠實聲明：測試結果多引自既有證據檔／STATUS.md，**本 session 未逐項重跑**，標為驗證債。

---

## 一、Session 自我盤點（15 項）

1. **Session 名稱：** NG0 / 長照 ltcs-ng 控制中樞（主控）
2. **所屬系統：** L1 子系統 — 長照
3. **負責人 / Owner：** NG0 控制中樞 session（Responsible）＋ Wilson（Accountable）
4. **負責的功能域：** 長照照護營運的 FHIR hub ＋身分/資料總管（身分主檔、醫療資料統一存放、機構場域、租戶）。
5. **可修改程式碼範圍：** `D:/life/ltcs-ng/**`（`backend/**`、`frontend/**`、`packages/fhir-ig/**`、`reliability/**`、`docs/**`、`infra/**`）。
6. **不可修改範圍：** `docs/family-integration/**`（GOV0 所有，已搬 `D:/333`）；其他 writer 的 dirty 檔（`STATUS.md`、`docs/PROGRESS.md` 等由各自 lane 維護）；`infra/secrets/**`（密鑰、未入版）；`C:/Users/Administrator/.claude/**`（全域治理，hook 擋）。
7. **已完成工作（🟢 verified + 證據）：**
   - **C-01 多租戶逐物件授權**：已實作、Codex 多輪審過。補掉申報台帳去重跨病人 IDOR（commit `d3729d8`）＋領域端點 leaky 攻防（commit `bcb2d46`）。測試：`cd backend && npx jest --config jest.config.js`；STATUS.md:20 記「905 測試綠、異質審 PASS」（本 session 未重跑→見 §13）。程式：`backend/src/tenant/`、`backend/test/cross-tenant.e2e-spec.ts`。
   - **C-02 可靠性骨幹**：durable scheduler/outbox/retry-DLQ 已建、17 份測試（STATUS.md:36 記「89 綠/33 需 Redis skip」）。live outbox 非重試錯誤快速進 DLQ parity（commit `01d27dc`）。程式：`reliability/src/runtime/bullmq/outboxQueue.ts`、`retryClassification.ts`。
   - **第一波五模組（用藥/菜單/倉儲/照顧者/輔具）**：功能交付。證據：`docs/evidence/five-module-acceptance-20261102.manifest.json`、`docs/evidence/five-module-batch-acceptance-20261105.md`、`docs/evidence/five-module-secret-scan-20261102.json`。
   - **四包錢計價（A 接線＋B 試算頁/bodyHub）、規範即時查詢、粉藍主題 A**：STATUS.md:9/20 記已交付驗收（金額/碼表為紅線、見 §15）。
   - **家族整合協調文件入庫**：commit `d52bc88`（6 檔、582 insertions）。
   - **OCR 語言模型烘入映像＋sha256 驗證**：commit `fab8452`。
8. **進行中工作（🟡 ongoing）：**
   - 輔具登記模組收尾：約 90%（功能交付、deployment closure 未閉合）。卡：第一波五模組正式 deployment closure 為 v2.5 下一單位（STATUS.md:27）。
   - 家族整合協調：告一段落（本輪契約對齊/L2清單/分工表/孤兒檔全結），維護態。
9. **尚未開始工作（🟠 未開工）：**
   - Patient resolver（查號台）實作：依賴 Contract C resolver 草稿定稿 →（先）OP-3。
   - metrics 端點、AuditEvent 讀取 API：可獨立做、不擋於 OP（見 `docs/FAMILY-REPLY-NG0-L2-GAP-20261107.md`）。
   - 五模組正式 deployment closure（v2.5）。
10. **被阻塞工作（🔴 blocked）：**
    - OP-3 asset_id↔subject resolver：卡 OP-1 binding 時間模型（須 Contract B v1.1 凍）+ Wilson 開 integration intent。卡源＝Wilson/契約，自 2026-11-07 起。
    - OP-4 SMART/OIDC＋分項 Consent：卡 Wilson 定正式 IdP。
    - C-01 生產級 RS256/JWKS：卡 Wilson 指定 IdP（STATUS.md:35，非本機環境 boot 直接 fail-closed 擋）。
11. **已提交 commit（`git log --oneline -10`，實測 HEAD）：**
    ```
    d52bc88 docs(family): 納入長照家族整合協調文件與 Codex 評估證據
    900ce19 docs: add five-system division tracker
    a12293a docs(family-integration): DL-19 Wilson 拍板選項 B — 租戶標籤三方統一走 FHIR metadata
    713f0e8 docs(family-integration): 記 DL-20261107-18 對 Wilson 回覆全白話簡短
    19ad4e1 docs(family-integration): 整合 NG0 回信、C2 Wilson 拍板方案 B、3 紅線 OP 時程、2 技術補充
    6c516c3 docs(family-integration): 整合 LC1 回信、分歧 2 處解決、FHIR egress 分期交付
    6ec0eee docs(family-integration): GOV0 M1 首次 commit — 五份治理文件初始化
    d9d3626 feat(safety-board): 安全看板套 iPad 卡片視覺語言
    7e3c4f5 feat(detail,handover): 個案詳情與交班看板套 iPad 卡片視覺語言
    33a8fc7 feat(cases): 個案清單套用 iPad 卡片視覺語言
    ```
12. **測試與驗收證據：**
    - 後端測試命令：`cd backend && npx jest --config jest.config.js`（`backend/package.json` scripts.test）。
    - 既有證據：`docs/evidence/five-module-backend-regression-20261102.json`、`five-module-frontend-regression-20261102.json`、`five-module-acceptance-20261102.manifest.json`、`five-module-secret-scan-20261102.json`。
    - STATUS.md:20 記 C-01「905 測試綠」；STATUS.md:36 記 C-02「89 綠/33 skip」。
    - exit code：**本 session 未重跑，無法附新 exit code**（見 §13）。
13. **尚未驗證的部分（🔴 verification debt）：**
    - 本 session 未重跑任何測試，上列綠數全引自既有證據/STATUS.md，非本輪新鮮證據。
    - C-01 殘留：其餘領域端點 leaky 覆蓋、update/remove 真 HAPI 回歸（HAPI 未起時 skip）。
    - 金額/碼表/配分：官方值已異質審零不符，但上線前仍須人工覆核（紅線）。
14. **需要其他 Session 協助：**
    - GOV0：Contract C resolver §5 草稿定稿、Contract B v1.1 租戶 crosswalk＋OP-1 時間模型凍結。（§3.2 擴職責已於 2026-11-09 02:13 Wilson 回「A」正式 FROZEN 生效、DL-33，雙重確認齊，不再待補。）
    - LC1/PQ2/HIS：日常技術協調（crosswalk、事件 meta 對齊）直接互通。
15. **需要 Wilson 拍板：**
    - 正式 IdP（解 C-01 RS256 ＋ OP-4）。
    - 四包錢金額/碼表/部分負擔/配分官方正本覆核（紅線）。
    - Batch7-8 申報/薪資（金流）、支審 API 版次、Tier2 醫師簽章。
    - 是否分享長照家屬/個資/權限規格給 PQ2（實質對外分享）。
    - C-02 告警升級對象/管道、正式部署保證（Redis fsync/多副本/互斥）。
    - Gemini 金鑰輪替（「不急」）＋去識別 gateway 前維持 blocked。

---

## 二、詳細規格表（20 欄位）

| 欄位 | 內容 |
|---|---|
| 系統名稱 | 長照 ltcs-ng（白話：長照照護的戶政＋總檔案室） |
| 系統代號 | NG0 |
| 核心責任 | 家族 FHIR hub＋身分/資料主檔；照護身分權威＋跨系統身分對照 owner |
| 權威資料 | canonical Patient/Device/Organization/Location/bed-assignment/RelatedPerson、租戶(`_security`)、輔具登記 |
| 非權威資料 | 醫療病歷/院內病人主檔（HIS）、室內外定位幾何(LC1)、體適能/醫材硬體(PQ2) |
| 對外提供 | FHIR canonical resource、安全事件 ingest（Contract B，Flag/Observation）、FHIR hub 查詢、`/health`（`backend/src/health.controller.ts`）；NOT-BUILT：metrics、AuditEvent 讀取 API、subject/consent/policy 查詢、resolver |
| 接收來源 | LC1 安全事件/位置 crosswalk、PQ2 體適能 Observation（Contract A）、HIS 病歷號（對照、不覆寫） |
| 禁止事項 | 不碰 HIS 病歷主檔、不碰 LC1 幾何、不碰 PQ2 硬體、不蓋 L2 本體、不改凍結 Contract A/B、不碰 `docs/family-integration/**` |
| 使用者角色 | 機構管理者、照服員、個管師、藥師、家屬（RelatedPerson）、訪客（受限） |
| 功能域 | 身分/機構/場域/床位、用藥、評估、生命徵象、交班、計價申報、輔具、照顧者支援 |
| 主要模組 | `backend/src/app.module.ts:62`（50+ 模組掛載）；AuthModule(SMART v2)/TenantModule(C-01)/DeidModule(M3) 全域；`reliability/src/runtime/bullmq/`（C-02） |
| 資料模型 | FHIR R4 資源（`packages/fhir-ig/structuredefinitions/`）；識別碼：canonical Device.id ↔ LC1 asset_id crosswalk（解析權在 NG0 hub） |
| 身分與權限 | C-01 逐物件授權（租戶範圍，`backend/src/tenant/`）；RBAC/能力疊加層 NOT-BUILT；生產 RS256/JWKS 待 IdP（fail-closed） |
| 個資邊界 | 真名/病人識別走 DeidModule（M3 去識別，opaque patient id）；OCR 原圖不上雲、僅本機去識別文字可送（守衛未實作前 Gemini blocked，STATUS.md:30） |
| 跨系統介接 | 對 LC1/PQ2 走 hub-mediated（禁 N×N）；租戶走 FHIR `meta.security`、能力走 `meta.tag`（DL-19）；驗證＝逐物件授權＋將來 resolver |
| 失敗處理 | C-02：retry 分類（`retryClassification.ts`）、outbox、DLQ、補掃、冪等；非重試錯誤快速進 DLQ（`01d27dc`） |
| 稽核要求 | AuditEvent profile（`packages/fhir-ig/structuredefinitions/clinical/StructureDefinition-LtcsAuditEvent.json`）已定；讀取 API NOT-BUILT；事件是否落盤待實測 |
| 測試證據 | `backend` jest（見 §12）；`docs/evidence/five-module-*`；secret-scan `five-module-secret-scan-20261102.json` |
| 部署狀態 | 開發/測試中；五模組正式 deployment closure 未閉合（v2.5）；C-02 live 待部署階段；未上生產 |
| 風險 | 安全：生產 token 驗證未接（fail-closed 擋著）；隱私：去識別 gateway 未完成；資料錯配：resolver 未做（紅線正確性）；權責：§3.2 擴職責已 FROZEN 生效（2026-11-09 Wilson「A」/DL-33，前述語意差已消解） |
| 下一步 | **可立即開工**：補 C-01 其餘領域端點 leaky 攻防測試（`backend/test/` 比照 `cross-tenant.e2e-spec.ts` 新增各領域 deny 案例，不等人、非紅線） |

---

## 三、固定回報 6 項

1. **真正完成多少：** 地基層（C-01 授權、C-02 骨幹）＋第一波五模組功能 ≈ **70%**（依據：功能交付＋測試既有綠；但 deployment closure 未閉合、生產 IdP 未接、resolver 未做）。
2. **還剩多少：** ≈ 30%——五模組 deployment closure、生產 IdP/Consent、Patient resolver、metrics/audit API、規格凍結後的垂直模組。
3. **最重要 3 阻塞：**
   - OP-3 resolver 卡 OP-1 時間模型凍結（卡 GOV0 契約定稿＋Wilson 開 intent）。
   - C-01 生產 RS256 卡 Wilson 指定 IdP。
   - 金額/碼表上線卡 Wilson＋官方正本。
4. **下一個可立即開工任務：** 補 C-01 其餘領域端點 leaky 攻防測試（比照 `backend/test/cross-tenant.e2e-spec.ts` 新增各領域 deny 案例）——可直接動手、不等人、非紅線。
5. **需要其他 Session：** GOV0 定稿 Contract C resolver §5＋凍 Contract B v1.1/OP-1；LC1/PQ2 對 crosswalk 與事件 meta。
6. **需要 Wilson 決定：** 正式 IdP、金額官方正本、PQ2 分享與否、C-02 部署保證、Gemini 金鑰（見 §15）。

---

## 契約 FROZEN 引用（實查 HANDOVER §2/§6a）
- **Contract A**（PQ2↔NG0 體適能→FHIR Observation）：canonical sha256 `403c4046`、PQ2 凍結 commit `0102745`；本樹路徑 `docs/design/CONTRACT-A-PLEQ-ltcs-ng-FHIR-mapping-v1.0.md`。
- **Contract B**（三方位置聯邦/hub-mediated）：canonical sha256 `b19e6dd6`、LC1 凍結 `7ef47ca`、NG0 frozen `41bf176`；本樹路徑 `docs/design/CONTRACT-B-location-federation-v1.0.md`。
- canonical 正本登記現由 GOV0 registry 保管（`D:/333/docs/family-integration/`，已搬遷）；NG0 `docs/design/**` 為對接副本。
