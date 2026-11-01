// 設定化 API：base 與 mock 策略皆可由環境變數覆寫。
// PoC 期間後端 BFF 可能未起，預設 auto fallback 到 mock，確保前端單獨可跑。

export const API_BASE: string = (import.meta.env.VITE_API_BASE as string) || '/api';
/** 本機 OCR agent only；正式瀏覽器不把影像送 BFF/Gemini。未設定時圖片上傳 fail-closed。 */
export const OCR_LOCAL_AGENT_URL: string = (import.meta.env.VITE_OCR_LOCAL_AGENT_URL as string | undefined) || '';

type MockMode = 'auto' | 'true' | 'false';
const rawMock = (import.meta.env.VITE_USE_MOCK as string | undefined) || 'auto';
const IS_PROD = !!import.meta.env.PROD;

// 🔴 Gate#11 fail-closed（Codex R 退修採納 C1）：正式建置(PROD)一律 fail-closed——
// 永不 mock、永不自動退回；授權/網路失敗必須顯示失敗，不得呈現「像真的」登入。
// PROD 刻意忽略 VITE_USE_MOCK，避免正式產物夾帶「切 mock」旁路；
// demo/展示需求改用 DEV 或 preview（非 PROD）建置。
// 僅開發(DEV)可用 VITE_USE_MOCK=true/false 明確切換，未指定為 auto。
export const MOCK_MODE: MockMode = IS_PROD
  ? 'false'
  : rawMock === 'true' || rawMock === 'false'
    ? rawMock
    : 'auto';

export const FORCE_MOCK = MOCK_MODE === 'true';
// NO_FALLBACK：禁止 fallback，網路/授權失敗即報錯。PROD 恆為 true（無例外）。
export const NO_FALLBACK = MOCK_MODE === 'false';

// 🔒 姓名顯示遮罩（去敏鐵規：不得顯真名）（Codex R 退修採納 C2）：
// PROD 強制遮罩，不可由環境變數關閉——避免正式產物夾帶「關遮罩」旁路。
// 正式的授權臨床全覽須由後端綁角色/稽核（列後續 Gate），非前端全域旗標。
// 僅開發(DEV)可用 VITE_DISPLAY_MASK_NAMES=false 供開發核對。
export const DISPLAY_MASK_NAMES: boolean = IS_PROD
  ? true
  : (import.meta.env.VITE_DISPLAY_MASK_NAMES as string | undefined) !== 'false';
