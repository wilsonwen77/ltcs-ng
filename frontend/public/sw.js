/* LTCS-NG PWA service worker — T1 app shell only.
 * 只快取靜態殼；/api 一律不快取（資料正確性優先）；離線寫入由 app 層 offlineWriteGuard 擋。 */
const CACHE = 'ltcsng-shell-v1';
const SHELL = ['/', '/index.html', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // 只處理同源 GET；/api 與非 GET 一律走網路（不快取資料、不攔寫入）。
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api')) return;
  // 導覽請求：network-first，離線退回殼。
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html').then((r) => r || caches.match('/'))));
    return;
  }
  // 其他靜態：cache-first。
  e.respondWith(caches.match(req).then((r) => r || fetch(req)));
});
