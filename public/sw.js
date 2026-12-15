// noinspection JSUnresolvedReference,JSValidateJSDoc,JSCheckFunctionSignatures
// WebStorm's JavaScript engine has no service worker library, so it cannot resolve FetchEvent,
// clients or waitUntil here. The file is type-checked by tsc instead: tsconfig.sw.json (npm run check).
// Offline for the booth, and never stale after a deployment.
// - Pages (HTML): network first, with a short timeout, so a new deployment shows up on the next load.
//   With the cable unplugged (or a captive Wi-Fi that hangs), the cached page is served.
// - /assets/: file names carry a content hash, so a cached file is never wrong: cache first.
// - Install caches the pages and every asset they reference, so one online visit is enough
//   for the game and the board to start offline.
/// <reference lib="webworker" />
// Type-checked by tsconfig.sw.json (npm run check): `self` here is the service worker scope.
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));

const CACHE = "headline-v2";
const PAGES = ["/", "/board", "/card"];
const EXTRA = ["/icon.svg", "/manifest.webmanifest"];
const NET_TIMEOUT_MS = 3000;

async function precache() {
  const cache = await caches.open(CACHE);
  const assets = new Set(EXTRA);
  for (const page of PAGES) {
    const res = await fetch(page, { cache: "no-cache" });
    if (!res.ok) continue;
    const html = await res.clone().text();
    await cache.put(page, res);
    for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) assets.add(m[1]);
  }
  await cache.addAll([...assets]);
}

sw.addEventListener("install", (/** @type {ExtendableEvent} */ ev) => {
  ev.waitUntil(precache().then(() => sw.skipWaiting()));
});

sw.addEventListener("activate", (/** @type {ExtendableEvent} */ ev) => {
  ev.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((k) => k !== CACHE);
      await Promise.all(old.map((k) => caches.delete(k)));
      await sw.clients.claim();
      // The first worker served cached pages whose assets a new deployment had removed: a bare HTML page
      // with no game. Pages opened under it are reloaded once, now that pages come from the network.
      if (old.includes("headline-v1")) {
        for (const c of await sw.clients.matchAll({ type: "window" })) c.navigate(c.url).catch(() => {});
      }
    })(),
  );
});

/** @param {URL} url */
function pageKey(url) {
  const p = url.pathname.replace(/\.html$/, "").replace(/\/index$/, "/");
  return PAGES.includes(p) ? p : null;
}

/**
 * @param {FetchEvent} ev
 * @param {Request} req
 * @param {string} key
 */
async function networkFirst(ev, req, key) {
  const cache = await caches.open(CACHE);
  const timeout = new Promise((resolve) => setTimeout(resolve, NET_TIMEOUT_MS, null));
  const net = fetch(req)
    .then((res) => {
      // The worker may be stopped once the response is sent: keep it alive until the copy is stored.
      if (res.ok) ev.waitUntil(cache.put(key, res.clone()));
      return res;
    })
    .catch(() => null);
  const res = await Promise.race([net, timeout]);
  if (res) return res;
  return (await cache.match(key, { ignoreVary: true })) ?? (await net) ?? Response.error();
}

/**
 * @param {FetchEvent} ev
 * @param {Request} req
 */
async function cacheFirst(ev, req) {
  const cache = await caches.open(CACHE);
  // Hashed names make the content fixed, so a header such as Vary: Origin must not cause a miss
  // (install stores these without an Origin; the page's module requests carry one).
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) ev.waitUntil(cache.put(req, res.clone()));
  return res;
}

sw.addEventListener("fetch", (/** @type {FetchEvent} */ ev) => {
  const req = ev.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== sw.location.origin) return;
  const key = req.mode === "navigate" ? pageKey(url) : null;
  if (key) ev.respondWith(networkFirst(ev, req, key));
  else if (url.pathname.startsWith("/assets/") || EXTRA.includes(url.pathname)) ev.respondWith(cacheFirst(ev, req));
});
