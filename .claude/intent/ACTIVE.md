# INTENT-SPEC：ltcs-ng 持續開發平行計畫

- status: frozen
- intentMode: program-envelope
- projectId: ltcs-ng
- taskId: ltcs-ng-program-continuous-20261023
- parentTaskId: ltcs-ng-p0-gate
- canonicalRoot: D:/life/ltcs-ng
- expiresAt: 2026-12-31T23:59:59+08:00
- risk: L
- owner: Wilson
- authorizedBy: Wilson（2026-10-23 明示開啟多 session／多子代理持續開發）
- controllerCanIssueChildPackets: true
- maxConcurrency: 6

## 目標一句話

在已完成的 P0 安全地基上持續建設長照業務模組；根控制 session 可把已規劃工作拆成最多六個互不重疊的子任務，自動派工、收據回傳、整合與非作者審查，不必每一批再請 Wilson 手動改本檔。

## 可執行驗收

1. 每個子任務先建立並驗證 `qf-cross-session-task-packet.v1`；allowed targets 必須是本檔 Exact targets 的子集。
2. 同時施工的子任務不得共用 writer target；共享 schema、契約、lockfile、索引與整合檔由控制 session 排定單一 writer 時窗。
3. 每個 M/L 子任務都有直接相關的新測試、allow／deny／dependency；L 另有 mutation 與故意違規被擋的證據。
4. 子任務回傳 result receipt；控制 session 親自重跑關鍵檢查並整合，Critical/Major 未清零不得完成。
5. Batch1-2 可立即施工；其後已在北極星／規格中定義的非紅線批次可由控制 session 自動接續。

## 自動擴編規則

- 控制 session 可在本計畫內建立直接子任務、重試、改派 reviewer、進入下一個已定義批次，不再等 Wilson 複製貼上意圖。
- 子任務只能縮小範圍，不能改本檔、不能替換控制 session、不能派同級 session。
- 目錄可平行；同一檔案仍維持一個 writer。整合前核對介面、schema、測試與 dirty state。
- 總並行上限六個；重複失敗三輪即停損。

## 不做清單

- 不部署正式環境、不對外發送或發布、不動 DNS、憑證、帳號權限與外部服務。
- 不使用真人或正式客戶資料；不做破壞性資料庫動作。
- 不自動處理金流、請款、薪資、法規申報、法律／隱私裁決或生命安全最終決策；這些仍回 Wilson。
- 不改全域 `~/.claude`、其他專案或本檔自身。
- 不以多 session 取代獨立驗證；多數同意不是正確證據。

## 停損線

- 目標超出本計畫、碰紅線、需要改架構北極星、writer 衝突無法解除，或 Critical/Major 三輪未清零時停止並回報 Wilson。
- 缺 intent／packet／source hash／writer ownership／測試依賴時 fail-closed。

## 風險與回滾

- schema、migration、FHIR profile、租戶隔離與去識別仍以 L 級處理，先備份再寫，完成後異質審查。
- 每個子任務保留精確 diff、測試證據與回復點；不得 reset、checkout 或 stash 他人工作。

## Exact targets

- AGENTS.md
- CLAUDE.md
- backend/src/**
- backend/test/**
- backend/package.json
- backend/package-lock.json
- frontend/src/**
- frontend/test/**
- frontend/package.json
- frontend/package-lock.json
- reliability/**
- packages/**
- infra/**
- prisma/schema.prisma
- prisma/migrations/**
- scripts/**
- tests/**
- docs/**
- package.json
- package-lock.json
- acceptance.*.manifest.json
