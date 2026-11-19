# 唯讀根因診斷｜main baseline 4 suite / 5 測 cross-tenant 失敗

- **日期**：2026-11-19（台北）
- **診斷者**：ltcs-ng 自動開發控制（控制中樞）
- **授權邊界（NG0 轉達）**：只做**唯讀根因診斷**，**不動任何 tenant-authz 碼、不自行修**（修租戶授權＝C 級紅線，須 Wilson 看過根因才裁）。
- **前提實證**：於 HEAD `c1c72da`，`jest --maxWorkers=2` 全套 RED；`caregiver-support --runInBand` 單跑仍紅（非平行 flaky）。與 CR-18 無關（field-crypto 未接線）。
- **總結論**：**5 個失敗無一是真租戶隔離漏洞**。tenant-authz guard 本身正確；失敗全來自**測試 fixture 瑕疵／模擬缺口**（＋1 個真 minor：handover 用非標準參數查 Task）。

## 失敗清單（實測）
| # | 測試 | file:line | 期待 | 實得 | 家族 |
|---|---|---|---|---|---|
| 1 | 列表租戶隔離：leaky 下游含 B 租戶照顧者紀錄→403 | caregiver-support.spec.ts:71 | 403 | 200 | A |
| 2 | list 租戶隔離：leaky 下游含 B 租戶活動→403 | activity.spec.ts:191 | 403 | 200 | A |
| 3 | 列個案申訴：只回本病人、皆申訴碼 Task | complaint.spec.ts:153 | total 2 | 0 | B |
| 4 | 隔離（Codex 測試缺口）：同租戶 pat-A2 不入 pat-A1 清單 | complaint.spec.ts:167 | total 1 | 0 | B |
| 5 | 列待辦：只回本病人 Task | handover-task.spec.ts:82 | total 2 | 0 | B |

---

## A 類（#1、#2）＝測試 fixture 瑕疵，**非漏洞**
**現象**：leaky 下游（FakeFhirStore(true)）注入一筆他租戶（TENANT_B）記錄，期待伺服器端逐物件授權把它擋成 403 CROSS-TENANT；實得 200。

**根因（實證）**：
- 測試種的他租戶記錄 subject＝`Patient/pat-B1`（見 caregiver-support.spec.ts:66 `careObs('cs-b1','pat-B1',TENANT_B)`、activity.spec.ts:188 同型）。
- 但 list 查詢用 `subject/patient = Patient/pat-A1`。
- FakeFhirStore：`leaky=true` **只跳過 `applySecurityFilter`（_security）**（fixtures.ts:120），**仍無條件跑 `applyQueryFilters`（含 subject 過濾，:121）**。
- 故那筆 B 記錄（subject=pat-B1）在進到 controller 的 `enforce()` **之前**就被 subject 過濾器剔除（fixtures.ts:372-376）→ 清單為空 → 走到 `res.status(200)`。
- **guard 本身正確**：tenant-authz `enforce`→`enforceNode`→`assertResource`（tenant-authz.service.ts:41-59, 99-108）對 Bundle 逐 entry 檢查；他租戶標籤→`CROSS_TENANT` 403、無標籤→`UNTAGGED_RESOURCE` 403（fail-closed）。只要那筆 B 記錄真的到達 enforce，必被擋。本測從未讓它到達。
  - 證據效力標記（誠實）：此處「bundle entry 他租戶→403」為 **code-trace 推論**，另有**既有通過的 deny 測**佐證同一 guard 在 read/create 路徑確實 403（如 activity.spec.ts:155-157「跨租戶 A 建 B 病人→403 CROSS-TENANT」、complaint.spec.ts:122「TENANT_B token 對 pat-A1→403」，皆在本次**通過**清單）。searchset-bundle-entry 路徑的**直接通過實測**，正是 A 類修法（方案甲）會補上的那條——換言之這 2 條紅測修正後，反而成為 guard 正確性的正面實證。

**最小修法（只改測試，無須動產品碼）**：
- 方案甲（推薦）：把 leaky 種的他租戶記錄 subject 改成 `Patient/pat-A1`（同 subject、租戶 B），使其通過 subject 過濾、抵達 `enforce`，即可真正觸發 403。這才是「下游 compartment 外洩『本病人』查詢卻混入他租戶同 subject 記錄」的真實威脅模型。
- 方案乙：擴充 FakeFhirStore `leaky=true` 連 subject 過濾一併跳過（模擬「下游完全無視查詢條件」），但較不真實、且會連帶影響其它 leaky 測。
- 建議採甲。

## B 類（#3、#4、#5）＝測試 fixture 模擬缺口，**非漏洞**（＋1 真 minor）
**現象**：剛以 POST 建了 N 筆 pat-A1 的申訴/待辦 Task，list 卻回 0。

**根因（實證）**：
- 申訴/交班用 **FHIR Task**，病人連結在 `Task.for.reference`（complaint.controller.ts:88、handover-task.controller.ts:77 建單時寫 `for`）。
- list 查詢：complaint 用 `search('Task', { patient: 'Patient/pat-A1', ... })`（:221）；handover 用 `search('Task', { subject: 'Patient/pat-A1', ... })`（:192）。
- FakeFhirStore `applyQueryFilters` 對 patient/subject 參數**只比對 `r.subject?.reference ?? r.patient?.reference`**（fixtures.ts:372-375），**不認 `Task.for`** → 所有 Task 被濾掉 → 回 0。
- 這是**測試替身（FakeFhirStore）未模擬 FHIR 的 Task `patient` 搜尋參數→`Task.for` 對應**；真 HAPI 會對應。**非產品隔離漏洞、非 tenant-authz 問題**。

**最小修法（測試基建）**：
- 擴充 FakeFhirStore `applyQueryFilters`：當 `resourceType==='Task'` 時，patient/subject 參數也比對 `r.for?.reference`（並視需要 `owner`/`requester`）。一改，3 測同時轉綠。

**🟡 附帶真 minor（非隔離、建議修產品）**：
- handover-task list 用 **`subject`** 參數查 Task（:192）。FHIR Task **無標準 `subject` 搜尋參數**，病人面參數是 `patient`（→`Task.for`）。對真 HAPI 這條可能也回空。建議 handover 比照 complaint 改用 `patient` 參數。此為行為正確性 minor，仍非租戶隔離漏洞。

---

## 給 Wilson 的裁示點
1. 上述修法**皆不碰 tenant-authz 授權碼**（A 類改測試 fixture、B 類改測試替身、minor 改 handover 查詢參數）。若同意，屬 M/S 級、可由對應 lane 寫者施作，非 C 級紅線。
2. tenant-authz guard 經此診斷**反而得到正面佐證**（fail-closed、逐 entry、他租戶/無標籤皆 403）。
3. 這 4 suite 的紅是「負向測領先實作／測試替身缺口」，不代表 P0 隔離破口；但在修綠前，CI 全綠門檻會被這 4 條擋住，建議儘快安排測試修正輪（與 CR-18 不同檔不同寫者，可並行）。

> 本診斷全程唯讀，未修改任何原始碼，未碰 tenant-authz。
