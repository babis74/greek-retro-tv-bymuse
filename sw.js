// Service worker — offline shell for the installed PWA.
// Only same-origin app files are cached (page, bundle, styles, icons).
// The programmes themselves stream from YouTube and need network,
// exactly like a real television needs its antenna.
const CACHE = "ert-retro-v5";
const SHELL = [
  "./",
  "./index.html",
  "./assets/app.js",
  "./assets/app.css",
  "./manifest.webmanifest",
  "./icon.svg",
  "./icon-maskable.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Stale-while-revalidate: instant open from cache, fresh copy fetched
  // in the background so updates land on the next visit.
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(event.request, { ignoreSearch: true });
      const network = fetch(event.request)
        .then((response) => {
          if (response.ok) cache.put(event.request, response.clone());
          return response;
        })
        .catch(() => cached);
      if (cached) return cached;
      const response = await network;
      if (response) return response;
      if (event.request.mode === "navigate") return cache.match("./index.html");
      return new Response("", { status: 504 });
    }),
  );
});
