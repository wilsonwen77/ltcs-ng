# 官方 HL7 FHIR Validator（Level-2 結構＋profile）— ltcsng-validator

獨立容器，封裝 HL7 官方 `validator_cli.jar`（版本/sha256 鎖定於 `validator.lock.json`），
用於對 FHIR 資源做 **Level-2 驗證**（結構、cardinality、資料型別、ValueSet/CodeSystem、profile 符合度）。

- **不碰運行中 HAPI、不佔主機埠**：純 CLI，一次性 `--rm` 執行。
- **可重現**：Dockerfile build 時釘版下載並 `sha256sum -c` 驗證，雜湊不符即 build 失敗（fail-closed）。
- **離線 profile**：baked 鎖定 IG `tw.iii.ltc.tgz`（來源見 `../ig-packages.lock.json`）。R4 core 定義由 validator 於首次執行取得並快取。

## Build
```bash
# 於 infra/ 目錄（build context＝infra/，Dockerfile 以 ig-packages/ 為相對來源）
docker build -f validator/Dockerfile -t ltcsng-validator:7.0.3 .
```

## 用法（Lane-G 官方 profile 驗證）
```bash
# 驗證單一資源（掛入待驗檔；-ig 指 baked IG；-version 鎖 R4）
docker run --rm -v "/абс/path/resource.json:/data/r.json:ro" ltcsng-validator:7.0.3 \
  -version 4.0.1 -ig /validator/igs/tw.iii.ltc.tgz /data/r.json

# 指定 profile（Lane-G 依 StructureDefinition canonical URL）
#   ... -profile https://<canonical>/StructureDefinition/<id> /data/r.json
```
退出碼：0＝無 error（可含 warning/info）；非 0＝有 error（驗證失敗）。Lane-G 以退出碼＋輸出 issue 清單判定。

## 測試（本目錄 test/）
- `test/valid-patient.json`：合法 R4 Patient → 預期通過（exit 0）。
- `test/invalid-patient.json`：**故意違規**（gender 非法碼 + 結構錯）→ 預期擋下（exit≠0、報 error）。
- 執行 `bash validate.sh test/valid-patient.json` / `... test/invalid-patient.json` 看對照。

## 紅線
本容器僅做**驗證**、不寫任何資料、不對接正式政府/環境。官方碼表/政府對接屬 Wilson 紅線，另案。
