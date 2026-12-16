"""
The offline cache, on a production build, in a browser profile that keeps its service worker.

1. One online visit caches the pages and every asset they use.
2. After a deploy (the cached page points at assets the server no longer has) the page still boots.
3. With the network off, the game and the board still start.
4. A browser still on the first worker (which served stale pages) recovers by itself.
5. Slow network (page slower than the worker's 3 s timeout): the cached page is served, and the late
   response still refreshes the cache, so the next deploy is not lost.

Run: npm run build, npx vite preview --port 4180, then  python e2e/offline_e2e.py [URL]
"""

import os, re, shutil, sys, tempfile, time

# Let context.route see the service worker's own fetches (Chromium).
os.environ.setdefault("PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS", "1")
from playwright.sync_api import sync_playwright

if len(sys.argv) > 2:
    sys.exit("usage: python e2e/offline_e2e.py [URL]")
URL = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("URL", "http://localhost:4180")).rstrip("/")
print(f"testing {URL}")

OLD_SW = """
const CACHE = "headline-v1";
const SHELL = ["/", "/board", "/icon.svg", "/manifest.webmanifest"];
self.addEventListener("install", (ev) => { ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (ev) => { ev.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", (ev) => {
  const req = ev.request; const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  ev.respondWith(caches.open(CACHE).then(async (cache) => {
    const key = url.pathname === "/board.html" ? "/board" : url.pathname === "/index.html" ? "/" : req;
    const hit = await cache.match(key);
    const net = fetch(req).then((res) => { if (res.ok) cache.put(key, res.clone()); return res; }).catch(() => hit);
    return hit ?? net;
  }));
});
"""

POISON = """async ([name, key]) => {
  const c = await caches.open(name);
  const r = await c.match(key);
  const t = (await r.text()).replace(/\\/assets\\/([A-Za-z-]+)-[A-Za-z0-9_-]+\\.(js|css)/g, '/assets/$1-GONE.$2');
  await c.put(key, new Response(t, { headers: { 'content-type': 'text/html' } }));
}"""

fails = []


def check(ok, what):
    print(("ok   " if ok else "FAIL ") + what)
    if not ok:
        fails.append(what)


GAME_UP = "!!window.__hta"
BOARD_UP = "document.querySelectorAll('#board-list li').length > 0"


def booted(pg, test):
    """The page's script ran (it builds things a bare HTML page does not have) and its stylesheet applied."""
    try:
        pg.wait_for_function(f"({test}) && getComputedStyle(document.body).margin === '0px'", timeout=8000)
        return True
    except Exception:
        return False


def wait_worker(pg):
    pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=15000)


with sync_playwright() as p:
    prof = tempfile.mkdtemp(prefix="hl-sw-")
    try:
        c = p.chromium.launch_persistent_context(prof, viewport={"width": 1280, "height": 720})
        pg = c.new_page()
        pg.goto(URL + "/", wait_until="networkidle")
        wait_worker(pg)
        keys = pg.evaluate("async () => { const c = await caches.open('headline-v2'); return (await c.keys()).map(r => new URL(r.url).pathname) }")
        html = pg.evaluate("async () => (await fetch('/', { cache: 'no-store' })).text()")
        used = set(re.findall(r'(?:src|href)="(/assets/[^"]+)"', html))
        for css in [a for a in used if a.endswith(".css")]:
            text = pg.evaluate("async (u) => (await fetch(u, { cache: 'no-store' })).text()", css)
            used |= set(re.findall(r'url\((/assets/[^)"\']+)\)', text))
        fonts = [a for a in used if a.endswith(".woff2")]
        check(used and used <= set(keys), f"one visit caches the page and all {len(used)} assets it uses, {len(fonts)} fonts from the CSS included")
        check({"/", "/board", "/card"} <= set(keys), "the board and card pages are cached too")

        pg.evaluate(POISON, ["headline-v2", "/"])
        pg.reload(wait_until="networkidle")
        check(booted(pg, GAME_UP), "after a deploy the page still boots (pages come from the network first)")

        c.set_offline(True)
        pg.reload()
        check(booted(pg, GAME_UP), "offline: the game starts")
        pg.goto(URL + "/board")
        check(booted(pg, BOARD_UP), "offline: the board starts")
        c.set_offline(False)
        c.close()
    finally:
        shutil.rmtree(prof, ignore_errors=True)

    # A browser that met the first worker: stale page, dead assets, then the fixed worker arrives.
    prof = tempfile.mkdtemp(prefix="hl-sw-old-")
    try:
        c = p.chromium.launch_persistent_context(prof, viewport={"width": 1280, "height": 720})
        c.route("**/sw.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body=OLD_SW))
        pg = c.new_page()
        pg.goto(URL + "/", wait_until="networkidle")
        wait_worker(pg)
        pg.evaluate(POISON, ["headline-v1", "/"])
        c.unroute("**/sw.js")
        pg.goto(URL + "/")
        pg.wait_for_timeout(500)
        check(booted(pg, GAME_UP), "a browser on the old worker recovers by itself after the fix ships")
        c.close()
    finally:
        shutil.rmtree(prof, ignore_errors=True)

    # Slow network: the page answers after the worker's 3 s timeout.
    prof = tempfile.mkdtemp(prefix="hl-sw-slow-")
    try:
        c = p.chromium.launch_persistent_context(prof, viewport={"width": 1280, "height": 720})
        pg = c.new_page()
        pg.goto(URL + "/", wait_until="networkidle")
        wait_worker(pg)
        pg.evaluate("""async () => {
  const c = await caches.open('headline-v2');
  const t = (await (await c.match('/')).text()).replace('<head>', '<head><meta name="stale">');
  await c.put('/', new Response(t, { headers: { 'content-type': 'text/html' } }));
}""")
        seen = []
        def slow(route):
            seen.append(route.request.url)
            time.sleep(4.5)
            route.continue_()
        c.route(re.compile(re.escape(URL) + r"/$"), slow)
        pg.reload()
        check(booted(pg, GAME_UP) and pg.evaluate("!!document.querySelector('meta[name=stale]')"),
              f"slow network: the cached page is served after the timeout ({len(seen)} slow request)")
        stale = True
        for _ in range(20):
            pg.wait_for_timeout(500)
            stale = pg.evaluate("async () => (await (await caches.open('headline-v2')).match('/')).text().then(t => t.includes('name=\"stale\"'))")
            if not stale:
                break
        check(seen and not stale, "slow network: the late response still refreshes the cached page")
        c.unroute_all()
        c.close()
    finally:
        shutil.rmtree(prof, ignore_errors=True)

print("\nall ok" if not fails else f"\n{len(fails)} failed")
sys.exit(1 if fails else 0)
