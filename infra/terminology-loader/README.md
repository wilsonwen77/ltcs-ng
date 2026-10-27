# NHI drug terminology loader

One-shot、fail-closed（任何驗證不符就停止）的 HAPI 載入器。HAPI 7.4 明確禁止 `CodeSystem` 分區（`HAPI-1318`），所以國家健保藥碼在 DEFAULT/global partition 只存一份 canonical、版本與內容；病人／業務資源仍照原本 URL-based partition 隔離。

## 安全條件

- 只接受 `content=complete`、固定 canonical/id、非空且無重複碼的 CodeSystem。
- CodeSystem 的版本、筆數、版本 hash suffix 必須與 ETL manifest 一致。
- 實際 CodeSystem JSON bytes 的完整 SHA-256 必須與 manifest 一致；同筆數的內容竄改也會被拒。
- 以固定 resource id 執行 `PUT`，可重跑且不產生重複資源。
- URL-based partitioning 下固定走 `/fhir/DEFAULT/CodeSystem/...`；裸 `/fhir/CodeSystem/...` 會被 HAPI 誤解析。404 與已刪除資源的 410 tombstone 都視為可重建，其他錯誤 fail-closed。
- ETL 不輸出空字串 FHIR primitive；沒有中文品名時省略 `display`，避免 HAPI 正規化後造成假性讀回差異。
- 寫入 global CodeSystem 後讀回完整內容，並執行真碼 `true`、假碼 `false` 的 `$validate-code`。
- 寫入前先取得舊資源快照；後續失敗時恢復舊值，原先不存在則刪除本輪新建。回滾失敗一律非零，不假成功。
- 只接受專用 `ltcsng-terminology-loader` client 的 client credentials；token 必須帶 `ltcsng_terminology_admin=true`。一般租戶 token 可依 read scope 讀／驗碼，但不可維護 global CodeSystem。
- client secret 只從環境變數讀入；輸出不包含權杖、secret 或完整藥碼內容。
- 此工具不經一般 BFF 寫入路由；只供受控維運工作使用。

## 測試

```bash
npm test
```

正式執行使用 compose 的 `terminology-load` profile；執行前必須先用 ETL 產生 `backend/data/drug-master/CodeSystem-NHIDrugCode.populated.json` 與 `manifest.json`，在核准變更窗明示 `HAPI_AUTH_IMAGE_TAG=v7.4.0-0.1.1`，並在 Keycloak 建立上述專用 client／claim mapper。`TERMINOLOGY_CLIENT_SECRET` 只能放進 gitignored `infra/secrets/terminology.env`，不得沿用含 BFF client secrets／`DEID_SALT` 的 `bff.env`。缺任何一項都保持 blocked；未設定 image tag 時 compose 預設仍為現行 `v7.4.0-0.1.0`，避免一般 `up` 偷切新版。

隔離實測 1GiB PostgreSQL tmpfs 會在 45,217 筆術語索引時耗盡；3GiB 測試容量成功。正式容量不能直接照抄 3GiB，必須先量現行資料庫可用空間、索引成長與備份空間，再保留安全餘裕。

2026-10-27 最新隔離活證：`v7.4.0-0.1.1` 在全新資料庫以故意錯誤 known-code 觸發新資源 DELETE 回滾，GET 為 410；loader 隨後可由 410 重建 45,217 筆並連續兩次回 `verified`。非作者整批複審為 0 Critical／0 Major。測試容器已刪除，現行 `ltcsng-hapi` 仍以 `v7.4.0-0.1.0` 運行，未被隔離測試切換。

## 給 Claude／其他 AI 的接手前置

1. 先讀 `.claude/intent/ACTIVE.md`、根 `AGENTS.md`、`docs/MEDICATION-RESCUE-LEDGER-20261027.md`，再看工作樹；不得覆寫其他 writer 的 184 筆既有變更。
2. 不得恢復「每租戶一份 CodeSystem」：隔離 HAPI 已以 `HAPI-1318` 證明不可行。
3. 先重跑 loader 10/10、HAPI interceptor 111/111、`docker compose config --quiet`；不得使用會輸出展開 secrets 的 `docker compose config`。
4. 在全新隔離 HAPI／Postgres／Keycloak 建立專用 client，驗證：admin 只可在 DEFAULT 維護固定 `CodeSystem/ltcs-NHIDrugCode`；其他 canonical/id 與 tenant partition 均拒絕。一般 tenant token 可 read/validate，但 global PUT 403；ValueSet 不得因 CodeSystem scope 被放行。
5. 跑真 45,217 筆首次載入、第二次冪等、真碼 true／假碼 false、舊值快照復原與故意中斷回滾；確認 `/DEFAULT`、410 tombstone、空 `display` 與資料庫容量。未全綠前，不切換或重啟現行 `ltcsng-hapi`。
6. 接手 AI 必須先回報自己重現的結果，再決定下一步；不得把本 README 或前一 AI 摘要當成驗收證據。
7. 正式環境前置尚未完成：建立正式專用 client／secret、容量與備份檢查、變更／回復腳本、fresh final gate 與 Wilson／controller 確認。完成前只可做隔離準備，不得自行切換 image、重啟 HAPI 或載入正式資料庫。
