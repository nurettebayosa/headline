"""
Booth soak test: a bot plays N full runs in a row in one page, the way a booth day goes: run,
score screen, nobody types (the idle timer saves the score as FAN), confirmation, title, next run.
The game clock runs SPEED times faster; frame times are real. After each full reset the page logs
JS heap, frame-time p95/p99/worst, the cost of the reset, and the renderer's live GPU objects.

Run: npm run dev -- --port 5181 (or a production build: npm run build && npx vite preview --port 5181)
     python e2e/soak.py [runs=500] [speed=20]
Writes e2e/out/soak.csv and e2e/out/soak.json; fails if memory or GPU objects keep growing.
"""
import csv, json, os, sys, time
from playwright.sync_api import sync_playwright

RUNS = int(sys.argv[1]) if len(sys.argv) > 1 else 500
SPEED = int(sys.argv[2]) if len(sys.argv) > 2 else 20
URL = os.environ.get("URL", "http://localhost:5181")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)
GPU = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-precise-memory-info", "--js-flags=--expose-gc"]

with sync_playwright() as p:
    b = p.chromium.launch(args=GPU)
    pg = b.new_page(viewport={"width": 1600, "height": 900})
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(f"{URL}/?soak={RUNS}&speed={SPEED}", wait_until="networkidle")
    renderer = pg.evaluate("() => { const c = document.createElement('canvas').getContext('webgl2'); const d = c.getExtension('WEBGL_debug_renderer_info'); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : '?' }")
    t0 = time.time(); last = -1
    while True:
        st = pg.evaluate("() => ({ done: window.__soak.done, closed: window.__soak.closed, rows: window.__soak.rows.length })")
        if st["rows"] != last and st["rows"] % 25 == 0:
            print(f"{st['rows']:>4}/{RUNS} runs logged, {time.time() - t0:.0f} s", flush=True)
            last = st["rows"]
        if st["closed"] or time.time() - t0 > RUNS * 30 + 120: break
        pg.wait_for_timeout(2000)
    rows = pg.evaluate("() => window.__soak.rows")
    b.close()

with open(os.path.join(OUT, "soak.csv"), "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)

def mean(xs): return sum(xs) / len(xs) if xs else 0
n = len(rows); k = max(1, n // 10)
head, tail = rows[:k], rows[-k:]
heap_first = mean([r["heapMB"] for r in head if r["heapMB"] is not None])
heap_last = mean([r["heapMB"] for r in tail if r["heapMB"] is not None])
summary = {
    "runs": n, "speed": SPEED, "gpu": renderer, "minutes": round((time.time() - t0) / 60, 1),
    "heapMB_first10pct": round(heap_first, 1), "heapMB_last10pct": round(heap_last, 1),
    "heapMB_max": max(r["heapMB"] or 0 for r in rows),
    "frameP95_median": sorted(r["frameP95"] for r in rows)[n // 2],
    "frameP99_median": sorted(r["frameP99"] for r in rows)[n // 2],
    "frameWorst_max": max(r["frameWorst"] for r in rows),
    "resetMs_median": sorted(r["resetMs"] for r in rows)[n // 2],
    "resetMs_max": max(r["resetMs"] for r in rows),
    "geometries": sorted({r["geometries"] for r in rows}), "textures": sorted({r["textures"] for r in rows}),
    "programs": sorted({r["programs"] for r in rows}), "sceneObjects": sorted({r["sceneObjects"] for r in rows}),
    "pageErrors": errors[:5],
}
json.dump({"summary": summary, "rows": rows}, open(os.path.join(OUT, "soak.json"), "w"), indent=1)
print(json.dumps(summary, indent=1))

fails = []
if n < RUNS: fails.append(f"only {n} of {RUNS} runs finished")
if errors: fails.append("page errors")
if heap_last > heap_first * 1.5 + 5: fails.append(f"heap grew {heap_first:.1f} -> {heap_last:.1f} MB")
for key in ("geometries", "textures", "sceneObjects"):
    if len(summary[key]) > 2: fails.append(f"{key} keep changing: {summary[key]}")
print("\n" + ("FAIL: " + "; ".join(fails) if fails else "all ok"))
sys.exit(1 if fails else 0)
