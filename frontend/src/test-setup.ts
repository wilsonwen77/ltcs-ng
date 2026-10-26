// Vitest 全域前置：初始化 i18n 單例，讓任何 render t() 元件的測試都有來源語系（zh-Hant）可用，
// 否則 react-i18next 未初始化時 t() 會回傳 key、使既有中文斷言失敗。
// 僅初始化、不改語言；i18n.test.tsx 仍自行管理語言切換與模組重載。
import './i18n';
