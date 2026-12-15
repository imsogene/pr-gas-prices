// Offline support: app shell is cached; prices are fetched fresh when online and fall back to cache.
const CACHE = "gaspr-v1";
const SHELL = ["./", "index.html", "styles.css", "app.js", "config.js", "vendor/leaflet.js", "vendor/leaflet.css",
  "vendor/chart.umd.js", "manifest.webmanifest", "icons/icon-192.png", "data/gas_data.json", "data/gas_data.js"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.endsWith(".json")) {   // network first for data
    e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
