/**
 * Jest 全域設定：為測試注入去識別必要環境 (deny-list / salt)，
 * 使 loadConfig 的 fail-closed 驗證(啟用卻無名單/salt→拋錯)在測試環境有合法預設、
 * 又不削弱正式環境「必填」保證。個別測試可自行覆寫後還原。
 */
process.env.DEID_NAME_DENYLIST = process.env.DEID_NAME_DENYLIST ?? 'TEST-SEED-NAME';
process.env.DEID_SALT = process.env.DEID_SALT ?? 'test-deid-salt';
