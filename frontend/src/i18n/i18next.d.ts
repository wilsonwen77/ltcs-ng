// i18next 型別增強：以 zh-Hant 來源資源推導 key 型別，拼錯 key 在編譯期即報錯、
// 不致把原始 key 字串漏到 UI。僅型別層、無執行期行為。
import 'i18next';
import type { AppResources } from './locales/zh-Hant';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: AppResources };
  }
}
