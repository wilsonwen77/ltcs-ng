/**
 * Jest 全域設定：為測試注入去識別必要環境 (deny-list / salt)，
 * 使 loadConfig 的 fail-closed 驗證(啟用卻無名單/salt→拋錯)在測試環境有合法預設、
 * 又不削弱正式環境「必填」保證。個別測試可自行覆寫後還原。
 */
process.env.DEID_NAME_DENYLIST = process.env.DEID_NAME_DENYLIST ?? 'TEST-SEED-NAME';
process.env.DEID_SALT = process.env.DEID_SALT ?? 'test-deid-salt';

// 🔴 CR-18：欄位級加密預設啟用（fail-safe），啟用但缺 KEK → FieldCryptoService 建構 fail-closed 拒啟動。
// 測試環境注入「假測試 KEK」(32 bytes base64)，使 app bootstrap 不被擋、且 write-pipeline 加密 CR-13 身分證可運作。
// 個別測試可自行覆寫後還原。正式環境 KEK 走 compose secret（絕不入碼），缺則正確 fail-closed。
process.env.LTCS_FIELD_KEK = process.env.LTCS_FIELD_KEK ?? Buffer.alloc(32, 7).toString('base64');
