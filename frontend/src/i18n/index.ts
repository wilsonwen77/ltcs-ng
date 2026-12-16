// i18n 初始化：zh-Hant 為來源語系、en 空殼；fallbackLng=zh-Hant（缺 key 回退、不漏字）。
// 語言偏好存 localStorage（非敏感 UI 偏好）。
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { zhHant } from './locales/zh-Hant';
import { en } from './locales/en';

export const SUPPORTED_LANGS = ['zh-Hant', 'en'] as const;
export type Lang = (typeof SUPPORTED_LANGS)[number];
const LANG_KEY = 'ltcs-ng.lang';
// 來源／回退語系恆為 zh-Hant（最完整，缺 key 不漏字）。
export const DEFAULT_LANG: Lang = 'zh-Hant';
// 首次造訪的初始語言：正式 build 預設 zh-Hant；demo build 可設 VITE_DEFAULT_LANG=en
// 讓英文 demo 一開啟即英文（回退語系仍為 zh-Hant，不影響缺 key 安全）。
const INITIAL_LANG: Lang = import.meta.env.VITE_DEFAULT_LANG === 'en' ? 'en' : DEFAULT_LANG;

/** 讀取已存語言偏好；無/非法/拋錯 → 初始語言。 */
export function readSavedLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'zh-Hant') return saved;
  } catch {
    /* 無痕/封鎖：忽略，用初始語言 */
  }
  return INITIAL_LANG;
}

/** 切換語言並記憶偏好（供 LanguageSwitcher 一鍵切換）。 */
export function setLang(lang: Lang): void {
  void i18n.changeLanguage(lang);
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* ignore */
  }
}

void i18n.use(initReactI18next).init({
  resources: {
    'zh-Hant': { translation: zhHant },
    en: { translation: en },
  },
  lng: readSavedLang(),
  fallbackLng: DEFAULT_LANG, // 🔴 缺 en key → 回退 zh-Hant、不漏字
  interpolation: { escapeValue: false },
  returnNull: false,
  returnEmptyString: false, // 空字串也回退（避免空殼漏字）
});

export default i18n;
