// T1 PWA service worker 註冊。僅在正式建置(PROD)註冊，避免干擾 Vite DEV HMR。
// 失敗為非阻斷（PWA 殼是漸進增強，註冊失敗不影響一般使用）。
export function registerServiceWorker(): void {
  if (typeof import.meta !== 'undefined' && !import.meta.env?.PROD) return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* 非阻斷：註冊失敗不影響一般使用 */
    });
  });
}
