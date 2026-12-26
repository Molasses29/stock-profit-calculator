// 只管理本应用的离线资源。首页和 index.html 共用一个缓存入口。
const PREFIX = 'stock-pl-shell-';
const CACHE = PREFIX + '2';
const HOME = './index.html';
const ASSETS = ['./manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([HOME, ...ASSETS])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function load(req, key) {
  let response;
  try {
    response = await fetch(req);
  } catch (err) {
    const saved = await caches.match(key, { cacheName: CACHE });
    if (saved) return saved;
    throw err;
  }
  if (response.status === 200 && !response.redirected) {
    try {
      const cache = await caches.open(CACHE);
      await cache.put(key, response.clone());
    } catch { /* 缓存空间不足时仍返回网络内容 */ }
  } else if (response.status >= 500) {
    return (await caches.match(key, { cacheName: CACHE })) || response;
  }
  return response;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = new URL(url.pathname, url.origin).href;
  const matches = key => new URL(key, self.registration.scope).href === path;
  if (req.mode === 'navigate' && (matches('./') || matches(HOME))) {
    e.respondWith(load(req, HOME));
    return;
  }
  const asset = ASSETS.find(matches);
  if (asset) e.respondWith(load(req, asset));
});
