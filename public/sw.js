const CACHE = "lumivision-shell-v1";
const SHELL = ["/icons/lumivision-icon.svg", "/offline.html"];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
  );
  self.clients.claim();
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Never cache account, appointment, admin, API, or other potentially private responses.
  if (url.pathname.startsWith("/api/") || /login|account|admin|appointment|patient/i.test(url.pathname)) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => (await caches.match("/offline.html"))));
    return;
  }
  if (url.pathname === "/icons/lumivision-icon.svg" || url.pathname === "/offline.html") {
    event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
  }
});