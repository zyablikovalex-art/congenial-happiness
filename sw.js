// Offline-capable service worker for the PWA.
// Strategy: network-first (so a new deploy is always picked up when online),
// with the cache used only as an offline fallback. This avoids users getting
// stuck on a stale cached version after an update.
// Номер держать равным APP_VERSION в game.js — он же показан в меню.
const CACHE = "mini-football-v75";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./physics.js",
  "./game.js",
  "./rules.js",
  "./match-audio.js",
  "./assets/audio/yard.mp3",
  "./assets/audio/cheer.mp3",
  "./assets/anatomy.js",
  "./scene.js",
  "./net.js",
  "./vendor/three.min.js",
  "./vendor/peerjs.min.js",
  "./assets/fonts/onest-cyr.woff2",
  "./assets/fonts/onest-lat.woff2",
  "./assets/fonts/unbounded-cyr.woff2",
  "./assets/fonts/unbounded-lat.woff2",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  // Network-first: try the network, fall back to cache when offline.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && (res.type === "basic" || res.type === "default")) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => hit || caches.match("./index.html"))
      )
  );
});
