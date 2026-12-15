// Offline for the booth, and never stale after a deploy.
// - Pages (HTML): network first, with a short timeout, so a deploy shows up on the next load.
//   With the cable unplugged (or a captive Wi-Fi that hangs), the cached page is served.
// - /assets/: file names carry a content hash, so a cached file is never wrong: cache first.
// - Install caches the pages and every asset they reference, so one online visit is enough
//   for the game and the board to start offline.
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

self.addEventListener("install", (ev) => {
  ev.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((k) => k !== CACHE);
      await Promise.all(old.map((k) => caches.delete(k)));
      await self.clients.claim();
      // The first worker served cached pages whose assets a deploy had removed: a bare HTML page
      // with no game. Pages opened under it are reloaded once, now that pages come from the network.
      if (old.includes("headline-v1")) {
        for (const c of await self.clients.matchAll({ type: "window" })) c.navigate(c.url).catch(() => {});
      }
    })(),
  );
});

function pageKey(url) {
  const p = url.pathname.replace(/\.html$/, "").replace(/\/index$/, "/");
  return PAGES.includes(p) ? p : null;
}

async function networkFirst(req, key) {
  const cache = await caches.open(CACHE);
  const timeout = new Promise((resolve) => setTimeout(resolve, NET_TIMEOUT_MS, null));
  const net = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    })
    .catch(() => null);
  const res = await Promise.race([net, timeout]);
  if (res) return res;
  return (await cache.match(key, { ignoreVary: true })) ?? (await net) ?? Response.error();
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  // Hashed names make the content fixed, so a header such as Vary: Origin must not cause a miss
  // (install stores these without an Origin; the page's module requests carry one).
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  const key = req.mode === "navigate" ? pageKey(url) : null;
  if (key) ev.respondWith(networkFirst(req, key));
  else if (url.pathname.startsWith("/assets/") || EXTRA.includes(url.pathname)) ev.respondWith(cacheFirst(req));
});
