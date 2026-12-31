const CACHE = 'ifield-auth-v5';
const FILES = ['./', 'index.html', 'app.js', 'manifest.json', 'icon.png'];
self.addEventListener('install', e =>
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES).then(() => c.add('jsQR.js').catch(() => {})))));
// сначала сеть, чтобы обновления доходили, без сети берём из кэша
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return r;
  }).catch(() => caches.match(e.request)));
});
