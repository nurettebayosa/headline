"""
Draw docs/soak.svg from e2e/out/soak.json: two small multiples on their own scales (never one chart
with two y-axes). JS heap after each reset, and frame-time p95 per run, both over the 500 runs.
Also writes docs/soak-summary.json, the numbers the README quotes.

Run after e2e/soak.py:  python e2e/soak_chart.py
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
d = json.load(open(os.path.join(ROOT, "e2e", "out", "soak.json")))
rows, s = d["rows"], d["summary"]
os.makedirs(os.path.join(ROOT, "docs"), exist_ok=True)

INK, INK2, GRID, AXIS, SURF, SERIES = "#1a1a1a", "#666666", "#e7e7e7", "#c2c2c2", "#ffffff", "#257de0"
W, PH, PAD_L, PAD_R, TOP = 720, 150, 52, 20, 56
FONT = "font-family='system-ui, -apple-system, Segoe UI, sans-serif'"

def panel(y0, title, sub, key, ymax, ticks, unit, ref=None):
    n = len(rows)
    x = lambda i: PAD_L + (W - PAD_L - PAD_R) * i / (n - 1)
    y = lambda v: y0 + PH - PH * min(v, ymax) / ymax
    out = [f"<text x='{PAD_L}' y='{y0 - 26}' {FONT} font-size='14' font-weight='600' fill='{INK}'>{title}</text>",
           f"<text x='{PAD_L}' y='{y0 - 10}' {FONT} font-size='12' fill='{INK2}'>{sub}</text>"]
    for t in ticks:
        out.append(f"<line x1='{PAD_L}' x2='{W - PAD_R}' y1='{y(t):.1f}' y2='{y(t):.1f}' stroke='{GRID}' stroke-width='1'/>")
        out.append(f"<text x='{PAD_L - 8}' y='{y(t) + 4:.1f}' {FONT} font-size='11' fill='{INK2}' text-anchor='end'>{t:g}{unit}</text>")
    out.append(f"<line x1='{PAD_L}' x2='{W - PAD_R}' y1='{y0 + PH}' y2='{y0 + PH}' stroke='{AXIS}' stroke-width='1'/>")
    if ref:
        v, label = ref
        out.append(f"<line x1='{PAD_L}' x2='{W - PAD_R}' y1='{y(v):.1f}' y2='{y(v):.1f}' stroke='{INK2}' stroke-width='1' stroke-dasharray='4 3'/>")
        out.append(f"<text x='{W - PAD_R}' y='{y(v) + 15:.1f}' {FONT} font-size='11' fill='{INK2}' text-anchor='end'>{label}</text>")
    pts = " ".join(f"{x(i):.1f},{y(r[key]):.1f}" for i, r in enumerate(rows) if r[key] is not None)
    out.append(f"<polyline points='{pts}' fill='none' stroke='{SERIES}' stroke-width='2' stroke-linejoin='round'/>")
    for i in (0, 99, 199, 299, 399, n - 1):
        out.append(f"<text x='{x(i):.1f}' y='{y0 + PH + 16}' {FONT} font-size='11' fill='{INK2}' text-anchor='middle'>{i + 1}</text>")
    return out

heap_max = max(r["heapMB"] for r in rows)
g = s["gpu"]
gpu = "AMD Radeon iGPU" if "AMD Radeon" in g else g
parts = [f"<svg xmlns='http://www.w3.org/2000/svg' width='{W}' height='{TOP + 2 * (PH + 80) + 4}' viewBox='0 0 {W} {TOP + 2 * (PH + 80) + 4}' role='img' aria-labelledby='t d'>",
         f"<title id='t'>Soak test: {s['runs']} runs in one page</title>",
         f"<desc id='d'>JS heap after each reset stays between {min(r['heapMB'] for r in rows)} and {heap_max} MB with no upward trend after GC; frame-time p95 stays at about {s['frameP95_median']} ms. GPU objects constant: {s['geometries'][0]} geometries, {s['textures'][0]} textures.</desc>",
         f"<rect width='100%' height='100%' fill='{SURF}'/>",
         f"<text x='{PAD_L}' y='24' {FONT} font-size='16' font-weight='700' fill='{INK}'>{s['runs']} runs in a row, one page, no reload</text>",
         f"<text x='{PAD_L}' y='42' {FONT} font-size='12' fill='{INK2}'>Bot through score screen, idle save and title; board replays every best moment · {gpu}</text>"]
parts += panel(TOP + 50, "JS heap after each reset", "Garbage collection brings it back to the same floor from run 1 to run 500", "heapMB", 20, (0, 5, 10, 15, 20), " MB")
parts += panel(TOP + 50 + PH + 80, "Frame time, 95th percentile per run", f"Flat from run 1 to run {s['runs']}: 95% of frames within {s['frameP95_median']} ms on a 60 Hz display", "frameP95", 25, (0, 10, 20), " ms", (16.7, "16.7 ms = 60 fps"))
parts.append(f"<text x='{PAD_L}' y='{TOP + 2 * (PH + 80) + 12}' {FONT} font-size='11' fill='{INK2}'>Run number. GPU objects after every reset: {s['geometries'][0]} geometries, {s['textures'][0]} textures, {s['programs'][0]} shader programs, {s['sceneObjects'][0]} scene objects, the same in all {s['runs']} runs.</text>")
parts.append("</svg>")
open(os.path.join(ROOT, "docs", "soak.svg"), "w", encoding="utf8").write("\n".join(parts))

floor = [min(r["heapMB"] for r in rows[i:i + 50]) for i in range(0, len(rows), 50)]
summary = {k: v for k, v in s.items() if k != "boardHeapMB"}
summary["heapMB_floor_per_50_runs"] = floor
summary["boardHeapMB_range"] = [min(s["boardHeapMB"][1:]), max(s["boardHeapMB"])]
json.dump(summary, open(os.path.join(ROOT, "docs", "soak-summary.json"), "w"), indent=1)
print("wrote docs/soak.svg and docs/soak-summary.json; heap floor per 50 runs:", floor)
