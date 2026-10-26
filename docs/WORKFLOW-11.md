# 📐 長照 ltcs-ng — 自動開發工作法（專案 overlay）

> 落檔：2026-10-26 台北 ｜ 拍板：Wilson 2026-10-26（「都很棒」）｜ 維護：控制中樞
> 這是 `ltcs-ng` 的**唯一專案補充位置**（見 `docs/DOC-REGISTRY.md`）。全域 11 條正文只在 `C:/Users/Administrator/.claude/skills/qf-development-standard/references/standard.md` §0；其他檔只引用、不另存副本。
> 變更紀律：每次修訂在文末「版本紀錄」加一行；舊條標 `supersededBy`，不刪歷史。
> 衝突時以上位 QF kernel 與全域 standard 為準；本檔不能改成另一套審查節奏。

---

## 專案補充

- **第 7 條規格錨點**：每次模組驗收與整合／交付審，都比對 `SPEC-BASELINE.md`、`PROJECT-NORTHSTAR.md`、`docs/MODULE-MATRIX.md`；多做、少做或做歪列為 Major。
- **第 8 條平行上限**：以當前 `D:/life/ltcs-ng/.claude/intent/ACTIVE.md` 的 `maxConcurrency` 為準；共享 schema、契約、lockfile、索引與整合檔維持單一 writer 時窗。
- **第 9 條落地位置**：正式程式、測試、證據、決策與殘留均依 `docs/DOC-REGISTRY.md` 指向的唯一來源保存；禁止另建同角色文件。
- **第 9 條版本落地**：本專案 Git 根為 `D:/life/ltcs-ng`，首次基準為 `7b0c9232eedeeb0b6ee864207041c61e812058a7`。M/L 接工先跑全域 repository durability 預檢；模組驗收後只提交意圖列出的明確路徑，其他 lane 的髒檔只登記、不混入。
- **第 11 條專案紅線**：除全域紅線外，FHIR profile、租戶隔離、去識別、生命安全與真人照護決策均依 L 級處理；最終臨床或照護判斷仍回 Wilson／合格真人。
- **通知**：工作法、規格或全域政策變更，控制中樞在 `docs/DOC-REGISTRY.md` append 一筆並一次廣播；各 lane 於下一次接工或安全交接點重載。

---

## 版本紀錄
- 2026-10-26 v1：Wilson 拍板，11 條落為唯一正式版（整合「兩段式審查＋規格對齊＋輕資產」）。取代 PROGRESS 內舊「每改動即審」條（已標 supersededBy）。
- 2026-10-26 v1.1：接上全域 `qf-development-standard` §0；全域 11 條正文由本檔移至唯一全域來源，本檔只保留 `ltcs-ng` 規格錨點、並行上限、落地位置與領域紅線。v1 全文保留在本任務逐檔備份及版本紀錄，不再作活躍依賴。
- 2026-10-26 v1.2：接上全域 QF-05a repository durability；登記專案 Git 根、首次基準與模組明確路徑提交規則，避免完成成果停留在未提交工作樹。
