/*
 * Service Worker：让这个网页可以「添加到主屏幕」并离线打开。
 *
 * 策略：
 *   · 页面导航（打开应用）→ 先走网络，失败再回缓存（这样推了新代码下次打开就是新版）
 *   · 同源静态资源     → 先用缓存，同时后台悄悄更新
 *   · 跨域请求（行情） → 完全放行，不缓存，避免看到过期价格
 *
 * 改动发布后如果想让旧缓存立刻失效，把 CACHE 的版本号 +1 即可。
 */
const CACHE = 'stock-pl-shell-1';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  /* 行情接口（腾讯 / 新浪）一律走网络，不进缓存 */
  if (url.origin !== self.location.origin) return;

  /* 导航请求：网络优先，断网时用缓存顶上 */
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  /* 静态资源：缓存优先 + 后台更新 */
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
