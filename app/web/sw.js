// Offline support. Everything is fetched fresh when online (so updates show up right away)
// and falls back to the cached copy when offline.
const CACHE = "gaspr-v2";
const SHELL = ["./", "index.html", "styles.css", "app.js", "config.js", "vendor/leaflet.js", "vendor/leaflet.css",
  "vendor/chart.umd.js", "manifest.webmanifest", "icons/icon-192.png", "data/gas_data.json"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
