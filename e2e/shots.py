"""Visual audit: every screen of the game and the board at every size the house rules name.

Usage: python e2e/shots.py <url> [outdir]
Plays one real run (aiming with the test hooks), and on the way photographs the title, the stage
stinger, the HUD mid-run, the trade, the result card before and after saving, at each size. Then
the board, with a score to beat set. Writes PNGs plus overflow.json: any element wider than the
viewport, or any button cut off, at any size (an automatic check on top of looking).
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright

URL = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://localhost:5173"
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "out", "shots")
os.makedirs(OUT, exist_ok=True)
print("testing", URL)

SIZES = [(1920, 1080), (1536, 730), (1366, 768), (1280, 500), (1024, 768), (960, 1080), (768, 1024), (694, 1024),
         (683, 768), (640, 1080), (507, 1024), (390, 844), (360, 640), (844, 390), (390, 420)]
PHONE = {(390, 844), (360, 640), (844, 390), (390, 420)}
BOARD_SIZES = [(1920, 1080), (1366, 768), (1080, 1920), (960, 1080), (2560, 1440)]

# Anything poking out of the viewport, and any visible button not fully on screen.
OVERFLOW_JS = """() => { const W = innerWidth, H = innerHeight, bad = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')) continue;
    if (el.closest('canvas, #pops, #lock, #crosshair, #hitmark, .ticker-track')) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const scroller = el.closest('.end-wrap');
    if (!scroller && (r.right > W + 1 || r.left < -1)) bad.push({ el: (el.id ? '#' + el.id : el.className || el.tagName).toString().slice(0, 40), right: Math.round(r.right), left: Math.round(r.left), why: 'wider than the screen' });
    if (el.matches('button, a.btn') && !scroller && (r.bottom > H + 1 || r.top < -1)) bad.push({ el: (el.id || el.textContent.trim()).slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom), why: 'button off screen' });
  }
  const sx = document.scrollingElement; if (sx.scrollWidth > W + 1) bad.push({ el: 'page', why: 'horizontal scroll', w: sx.scrollWidth });
  return bad }"""

report = {}

def shoot(page, name, sizes, touch=None):
    for w, h in sizes:
        page.set_viewport_size({"width": w, "height": h})
        if touch is not None:
            page.evaluate("(t) => document.body.classList.toggle('touch', t)", (w, h) in PHONE if touch == "auto" else touch)
        page.wait_for_timeout(220)
        f = f"{name}_{w}x{h}.png"
        page.screenshot(path=os.path.join(OUT, f))
        bad = page.evaluate(OVERFLOW_JS)
        if bad: report[f] = bad

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-angle=d3d11", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 1920, "height": 1080})
    board = ctx.new_page()
    board.goto(URL + "/board", wait_until="networkidle")
    board.evaluate("""() => { localStorage.setItem('headline-tobeat', JSON.stringify({ name: 'V1C', score: 31250 })); }""")
    game = ctx.new_page()
    game.goto(URL + "/?nolock", wait_until="networkidle"); game.wait_for_timeout(1500)
    shoot(game, "1_title", SIZES, touch="auto")
    game.set_viewport_size({"width": 1920, "height": 1080}); game.evaluate("() => document.body.classList.remove('touch')"); game.wait_for_timeout(300)

    game.click("#play")
    t0 = time.time(); took = set()
    while time.time() - t0 < 140:
        mode = game.evaluate("() => window.__hta.mode()")
        if mode == "end": break
        cls = game.evaluate("() => { const b = document.getElementById('banner'); return b.hidden ? '' : b.className }")
        if cls == "stage-in" and "stinger" not in took:
            took.add("stinger"); game.wait_for_timeout(320); game.screenshot(path=os.path.join(OUT, "2_stinger_1920x1080.png"))  # after the wipe lands
        if cls == "flash" and "trade" not in took:
            took.add("trade"); game.wait_for_timeout(180); game.screenshot(path=os.path.join(OUT, "3_trade_1920x1080.png"))
        pk = game.evaluate("() => window.__hta.peek()")
        if pk:
            game.mouse.move(pk["x"], pk["y"]); game.wait_for_timeout(40)
            if pk["live"] and pk["left"] > 220:
                if "hud" not in took and time.time() - t0 > 40:
                    took.add("hud"); shoot(game, "4_hud", SIZES, touch="auto")
                    game.set_viewport_size({"width": 1920, "height": 1080}); game.evaluate("() => document.body.classList.remove('touch')"); game.wait_for_timeout(200)
                    continue
                game.mouse.down(); game.mouse.up(); game.wait_for_timeout(150)
        game.wait_for_timeout(30)
    print("run ended:", game.evaluate("() => window.__hta.mode()"), "score", game.evaluate("() => window.__hta.score()"))
    game.wait_for_timeout(900)
    shoot(game, "5_result", SIZES, touch="auto")
    game.set_viewport_size({"width": 1920, "height": 1080}); game.evaluate("() => document.body.classList.remove('touch')"); game.wait_for_timeout(300)
    for k in "QAE":
        game.locator("#keys button", has_text=k).first.click()
    game.click("#save"); game.wait_for_timeout(900)
    shoot(game, "6_saved", SIZES, touch="auto")

    board.reload(wait_until="networkidle"); board.wait_for_timeout(2500)
    shoot(board, "7_board", BOARD_SIZES)
    board.set_viewport_size({"width": 1920, "height": 1080})
    board.evaluate("() => localStorage.removeItem('headline-tobeat')"); board.reload(wait_until="networkidle"); board.wait_for_timeout(1500)
    board.screenshot(path=os.path.join(OUT, "7_board_no_target_1920x1080.png"))
    b.close()

json.dump(report, open(os.path.join(OUT, "overflow.json"), "w"), indent=1)
print(f"{len(os.listdir(OUT))} files in {OUT}; overflow findings at {len(report)} sizes")
for k, v in list(report.items())[:20]:
    print(" ", k, v[:3])
