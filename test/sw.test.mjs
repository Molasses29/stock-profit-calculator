import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const scope = 'https://example.org/calculator/';
const events = {}, removed = [], stored = new Map();
let status = 200;
const cache = { put: async (key, response) => stored.set(key, response) };
const caches = {
  keys: async () => ['stock-pl-shell-1', 'stock-pl-shell-2', 'other-app'],
  delete: async key => removed.push(key),
  open: async () => cache,
  match: async (key, options) => {
    assert.equal(options.cacheName, 'stock-pl-shell-2');
    return stored.get(key)?.clone();
  }
};
const self = {
  location: new URL(scope), registration: { scope }, clients: { claim() {} },
  addEventListener: (name, fn) => { events[name] = fn; }
};
vm.runInNewContext(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
  self, URL, caches, fetch: async () => {
    if (!status) throw new Error('offline');
    return new Response(String(status), { status });
  }
});
await new Promise(resolve => events.activate({ waitUntil: resolve }));
assert.deepEqual(removed, ['stock-pl-shell-1']);
function navigate(url) {
  let result;
  events.fetch({ request: { url, method: 'GET', mode: 'navigate' }, respondWith: p => { result = p; } });
  return result;
}
assert.equal(navigate('https://external.example/'), undefined);
assert.equal(navigate(scope + 'other.html'), undefined);
assert.equal(await (await navigate(scope)).text(), '200');
for (status of [503, 404, 0]) {
  const res = await navigate(scope + 'index.html?test');
  assert.equal(res.status, status === 404 ? 404 : 200);
  assert.equal(stored.get('./index.html').status, 200);
}
console.log('离线回退、缓存隔离、HTTP 错误与跨域放行通过');
