const CACHE_NAME = "shalom-tabernacle-v80b";

const CORE_FILES_TO_CACHE = [
  "./",
  "./index.html",
  "./app-config.js",
  "./vendor/qrcode.js",
  "./vendor/jsQR.js",
  "./auth-ui.js",
  "./app.js",
  "./manifest.json",
  "./logo.png",
  "./app-icon-192.png",
  "./app-icon-512.png"
];

const OPTIONAL_FILES_TO_CACHE = [
  "./Dash.jpg"
];

const EXCLUDED_PATHS = [
  "/api",
  "/admin",
  "/admin.html",
  "/admin.js",
  "/server.js",
  "/auth-store.js",
  "/.data",
  "/data"
];

function isExcludedPath(pathname) {
  return EXCLUDED_PATHS.some(
    (excluded) =>
      pathname === excluded ||
      pathname.startsWith(`${excluded}/`) ||
      pathname.endsWith(excluded)
  );
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        CORE_FILES_TO_CACHE.map((file) => cache.add(file))
      );
      await Promise.allSettled(
        OPTIONAL_FILES_TO_CACHE.map((file) => cache.add(file))
      );
    })
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );

  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  if (event.request.headers.get("range")) return;

  const url = new URL(event.request.url);

  // Never cache external APIs (e.g., Google Apps Script), video streams, or private admin pages.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/intro.mp4")) return;
  if (url.pathname.endsWith("/version.json")) return;
  if (isExcludedPath(url.pathname)) return;

  // Network-first for HTML/JS/manifest/assets so updates arrive fast while staying offline-ready.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, copy);
          });
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request, { ignoreSearch: true });
        if (cached) return cached;

        if (event.request.mode === "navigate") {
          return caches.match("./index.html");
        }
        return Response.error();
      })
  );
});
