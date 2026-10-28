# 🧪 隔離測試證據：藥碼表＋ValueSet 載入（整合退修 #3）

> 時間 2026-10-28 台北｜隔離 stack `ltcsng-isohapi`（iso-pg/iso-keycloak/iso-hapi）｜**完全不碰現行 HAPI**｜測試資料、非真人。
> 映像 `ltcsng-hapi-auth:iso-current`（現行源碼含 ValueSet 授權，Maven 116 綠）。

## 目的
證明 #3 的「ValueSet 載入」整條路在真 HAPI＋真 Keycloak＋現行攔截器下走通，且安全守住——在隔離環境，不碰 Wilson 紅線（現行 HAPI）。

## 作法
1. 以現行攔截器源碼重建 HAPI 映像 iso-current。
2. 起隔離 stack（host 埠 HAPI=18120、Keycloak=18121）。
3. Keycloak 配 realm ltcsng-test＋租戶 client（iso-test-a/b）＋**術語管理員 client**（iso-terminology-loader，claim `ltcsng_terminology_admin=true`）。
4. 以術語管理員跑 terminology-loader：載 CodeSystem（45,217 碼）＋ ValueSet-NHIDrugCode＋ValueSet-MedicationCode。

## 結果（實測）
- **載入器回報**：`status=verified`，terminology count=**45,217**，valueSets=[ltcs-NHIDrugCode, ltcs-MedicationCode]（readback＋validate-code 正反例皆驗）。
- **資料在**（admin GET `/DEFAULT/...`）：CodeSystem/ltcs-NHIDrugCode → **200**；ValueSet/ltcs-NHIDrugCode → **200**；ValueSet/ltcs-MedicationCode → **200**。
- **安全（故意違規被擋）**：非 admin（tenant-A）PUT 受控 ValueSet 到 DEFAULT → **403**；PUT 受控 CodeSystem → **403**（LTCS-AUTHZ-020/021）。

## 結論
#3 的 ValueSet 載入與攔截器授權在真 HAPI 下**端到端通過**，且非 admin 無法竄改受控術語（403）。

## 殘留／邊界
- 這是**隔離證據**；對**現行 HAPI** 的實際載入＝「切現行載碼表」紅線，仍待 Wilson 授權（需 terminology-admin 正式憑證、HAPI 新映像換版、QF_LIVE_OK）。
- 隔離 stack 測試後已拆除；bootstrap 的測試憑證為 dev-only、gitignore。
