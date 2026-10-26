// i18n 初始化：zh-Hant 為來源語系、en 空殼；fallbackLng=zh-Hant（缺 key 回退、不漏字）。
// 語言偏好存 localStorage（非敏感 UI 偏好）。
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { zhHant } from './locales/zh-Hant';
import { en } from './locales/en';

export const SUPPORTED_LANGS = ['zh-Hant', 'en'] as const;
export type Lang = (typeof SUPPORTED_LANGS)[number];
const LANG_KEY = 'ltcs-ng.lang';
export const DEFAULT_LANG: Lang = 'zh-Hant';

/** 讀取已存語言偏好；無/非法/拋錯 → 預設。 */
export function readSavedLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'zh-Hant') return saved;
  } catch {
    /* 無痕/封鎖：忽略，用預設 */
  }
  return DEFAULT_LANG;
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
