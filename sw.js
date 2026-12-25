// オフラインでも使えるようにアプリ本体とPDF.jsをキャッシュ
const CACHE = 'kyote-taisaku-v32';
const CORE = ['./', 'index.html', 'style.css', 'app.js', 'lis.js', 'sync.js', 'keys.js', 'data/jk_keys.js', 'data/mx_ids.js', 'data/avg.js', 'grade_mc.js', 'manifest.webmanifest', 'icon.svg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const cdn = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(u.hostname);
  if (u.origin !== location.origin && !cdn) return;
  if (cdn) { // CDNはキャッシュ優先
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => { const c = res.clone(); caches.open(CACHE).then(ca => ca.put(e.request, c)); return res; })));
    return;
  }
  // 自サイトはネット優先（更新をすぐ反映）、オフライン時はキャッシュ
  e.respondWith(fetch(e.request).then(res => { if (res.ok && !u.pathname.includes('/pdf/')) { const c = res.clone(); caches.open(CACHE).then(ca => ca.put(e.request, c)); } return res; })
    .catch(() => caches.match(e.request)));
});
