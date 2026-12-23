// Keeps the judge screen loadable with no Wi-Fi. Browsers only run service
// workers on https or localhost; see README for the pool network setup.
const CACHE = "judge-v3";
const SHELL = ["/judge", "/judge.js", "/routine-tablet.js", "/common.js", "/style.css", "/manifest.webmanifest", "/icon.svg"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.pathname.startsWith("/api/") || !SHELL.includes(url.pathname)) return;
  // Network first so updates arrive, cache when the network is down.
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
