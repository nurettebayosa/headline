"""
Booth soak test: a bot plays N full runs in a row in one page, the way a booth day goes: run,
score screen, nobody types (the idle timer saves the score as FAN), confirmation, title, next run.
The game clock runs SPEED times faster; frame times are real. After each full reset the page logs
JS heap, frame-time p95/p99/worst, the cost of the reset, and the renderer's live GPU objects.
The board runs alongside in the same browser, receiving every save and replaying every best moment;
its heap is sampled every 25 runs, after a forced collection (like the game page), so the log shows retained memory.

Run: npm run dev -- --port 5181 (or a production build: npm run build && npx vite preview --port 5181)
     python e2e/soak.py [runs=500] [speed=20]
Writes e2e/out/soak.csv and e2e/out/soak.json; fails if memory or GPU objects keep growing.
Also writes e2e/out/soak_spikes.json: every game frame over 50 ms with its run, phase and evidence,
next to the board page's own stalls at the same moment (how to read it: docs/soak-spikes.md).
"""
import csv, json, os, sys, time
from collections import Counter
from playwright.sync_api import sync_playwright

RUNS = int(sys.argv[1]) if len(sys.argv) > 1 else 500
SPEED = int(sys.argv[2]) if len(sys.argv) > 2 else 20
URL = os.environ.get("URL", "http://localhost:5181")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)
GPU = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-precise-memory-info", "--js-flags=--expose-gc"]

with sync_playwright() as p:
    b = p.chromium.launch(args=GPU)
    ctx = b.new_context(viewport={"width": 1600, "height": 900})
    errors = []
    # The second screen runs all day too: it gets every save and replays every best moment.
    board = ctx.new_page(); board.on("pageerror", lambda e: errors.append("board: " + str(e)))
    board.goto(f"{URL}/board", wait_until="networkidle")
    # The board's own stalls, in epoch ms like the game's spike log: a stall in both pages at once
    # points at what they share (GPU process, host), one in the board alone at the board's work.
    board.evaluate("""() => { const out = window.__boardSpikes = []; const at = (t) => Math.round(performance.timeOrigin + t);
        let prev = 0; const tick = (t) => { if (prev && t - prev > 50 && out.length < 5000) out.push({ kind: 'frame', at: at(prev), ms: Math.round((t - prev) * 10) / 10 }); prev = t; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        for (const type of ['long-animation-frame', 'longtask']) if ((PerformanceObserver.supportedEntryTypes || []).includes(type))
            new PerformanceObserver((l) => { for (const e of l.getEntries()) if (out.length < 5000) out.push({ kind: type, at: at(e.startTime), ms: Math.round(e.duration * 10) / 10,
                scripts: (e.scripts || []).slice(0, 3).map((s) => `${Math.round(s.duration)} ms ${s.invoker}`) }); }).observe({ type }); }""")
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(f"{URL}/?soak={RUNS}&speed={SPEED}", wait_until="networkidle")
    renderer = pg.evaluate("() => { const c = document.createElement('canvas').getContext('webgl2'); const d = c.getExtension('WEBGL_debug_renderer_info'); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : '?' }")
    BOARD_JS = """() => { window.gc?.(); return { heapMB: Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10,
        replay: !document.getElementById('replay').hidden, rows: document.querySelectorAll('#board-list li').length } }"""
    t0 = time.time(); last = -1; board_log = []
    while True:
        st = pg.evaluate("() => ({ done: window.__soak.done, closed: window.__soak.closed, rows: window.__soak.rows.length })")
        if st["rows"] != last and st["rows"] % 25 == 0:
            bs = board.evaluate(BOARD_JS); bs["run"] = st["rows"]; board_log.append(bs)
            print(f"{st['rows']:>4}/{RUNS} runs logged, {time.time() - t0:.0f} s, board heap {bs['heapMB']} MB", flush=True)
            last = st["rows"]
        if st["closed"] or time.time() - t0 > RUNS * 30 + 120: break
        pg.wait_for_timeout(2000)
    rows = pg.evaluate("() => window.__soak.rows")
    board.wait_for_timeout(1500)
    bs = board.evaluate(BOARD_JS); bs["run"] = len(rows); board_log.append(bs)
    spikes = pg.evaluate("() => window.__soak.spikes")
    board_spikes = board.evaluate("() => window.__boardSpikes")
    b.close()

for s in spikes:
    s["board"] = [e for e in board_spikes if e["at"] < s["at"] + s["ms"] + 20 and e["at"] + e["ms"] > s["at"] - 20]
spike_summary = {
    "thresholdMs": 50, "count": len(spikes), "runsWithSpikes": len({s["run"] for s in spikes}),
    "byMode": Counter(s["mode"] for s in spikes), "byPhase": Counter(s["phase"] for s in spikes),
    "withLoaf": sum(any(e["kind"] == "loaf" for e in s["evidence"]) for s in spikes),
    "withTimerGap": sum(any(e["kind"] == "timer" for e in s["evidence"]) for s in spikes),
    "withBoardStall": sum(bool(s["board"]) for s in spikes),
    "programsChanged": sum(s["programsAfter"] != s["programsBefore"] for s in spikes),
}
json.dump({"summary": spike_summary, "spikes": spikes, "board": board_spikes}, open(os.path.join(OUT, "soak_spikes.json"), "w"), indent=1)
print("spikes:", json.dumps(spike_summary))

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
    "boardHeapMB": [r["heapMB"] for r in board_log],
    "boardReplayShown": board_log[-1]["replay"],
    "pageErrors": errors[:5],
}
json.dump({"summary": summary, "rows": rows, "board": board_log}, open(os.path.join(OUT, "soak.json"), "w"), indent=1)
print(json.dumps(summary, indent=1))

fails = []
if n < RUNS: fails.append(f"only {n} of {RUNS} runs finished")
if errors: fails.append("page errors")
if heap_last > heap_first * 1.5 + 5: fails.append(f"heap grew {heap_first:.1f} -> {heap_last:.1f} MB")
bh = [r["heapMB"] for r in board_log]
if len(bh) > 4 and mean(bh[-2:]) > mean(bh[1:3]) * 1.5 + 5: fails.append(f"board heap grew {bh[1]} -> {bh[-1]} MB")
if not summary["boardReplayShown"]: fails.append("the board never showed a replay")
for key in ("geometries", "textures", "sceneObjects"):
    if len(summary[key]) > 2: fails.append(f"{key} keep changing: {summary[key]}")
print("\n" + ("FAIL: " + "; ".join(fails) if fails else "all ok"))
sys.exit(1 if fails else 0)
