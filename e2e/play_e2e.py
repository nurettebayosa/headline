"""
End-to-end check of the booth, through the real pages in a real browser, the way a player and the
staff use it: the board on one tab, the game on another, in the same browser profile.

1. Every one of the six angles can be hit on the head when the opponent is out (a wrong `dir` once
   hid a whole angle inside its own cover).
2. A full run with a bot that aims where a pre-aimed player would and clicks after the reveal:
   every click must land, even at the 8-10 fps of a headless browser, and the run must reach the
   score screen.
3. Three initials, save, the title comes back on its own, and today's list has the name.
4. The board tab showed the run live and lists the saved score.

Run: npm run dev -- --port 5181, then  python e2e/play_e2e.py [URL]   (default localhost:5181)
"""
import os, sys, time
from playwright.sync_api import sync_playwright

# The URL comes from the first argument or $URL. Any other argument is an error, so a mistyped
# run can never test localhost while you think it tests the live site.
if len(sys.argv) > 2:
    sys.exit("usage: python e2e/play_e2e.py [URL]")
URL = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("URL", "http://localhost:5181")).rstrip("/")
print(f"testing {URL}")
fails = []
def check(ok, what):
    print(("ok   " if ok else "FAIL ") + what)
    if not ok: fails.append(what)

with sync_playwright() as p:
    # Real GPU through ANGLE: the default headless SwiftShader runs this scene at about 9 fps.
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"])
    ctx = b.new_context(viewport={"width": 1600, "height": 900}, accept_downloads=True)
    errors = []
    board = ctx.new_page(); board.on("pageerror", lambda e: errors.append("board: " + str(e)))
    board.goto(URL + "/board", wait_until="networkidle")
    board.wait_for_timeout(800)
    check(board.locator("#replay").is_visible() and "demo" in board.locator("#replay-h").inner_text().lower(),
          "before anyone saves, the board plays a demo moment")
    # Staff name the event on the board's panel; it reaches the title and the take-home card.
    board.keyboard.press("Control+Shift+S")
    board.fill("#event-input", "Fan Fest · Day <2>")
    board.click("#event-form button"); board.wait_for_timeout(500)
    # And a score to beat (a pro's, or the house's): a bad entry is refused with a reason, a good one is pinned.
    board.fill("#tobeat-name-in", "!"); board.fill("#tobeat-score-in", "31,250")
    board.click("#tobeat-form button[type=submit]"); board.wait_for_timeout(300)
    check(board.locator("#tobeat-msg").inner_text().strip() != "" and board.locator("#tobeat-row").is_hidden(),
          f"a bad score-to-beat is refused with a reason ({board.locator('#tobeat-msg').inner_text()!r})")
    board.fill("#tobeat-name-in", "v1c"); board.click("#tobeat-form button[type=submit]"); board.wait_for_timeout(400)
    board.keyboard.press("Escape")
    tb = board.locator("#tobeat-row").inner_text().replace("\n", " ")
    check(board.locator("#tobeat-row").is_visible() and "V1C" in tb and "31,250" in tb, f"the board pins the score to beat ({tb!r})")
    day_text = board.locator("#board-day").inner_text()
    check("fan fest · day 2" in day_text.lower(), f"the staff panel names the event on the board ({day_text!r})")
    game = ctx.new_page(); game.on("pageerror", lambda e: errors.append("game: " + str(e)))
    # ?nolock: the test aims with the cursor. The view still turns toward the aim, the crosshair still
    # sits in the centre, and a click still fires at the aim of the frame on screen.
    game.goto(URL + "/?nolock", wait_until="networkidle"); game.wait_for_timeout(1200)
    check(game.locator("#event-tag").inner_text().strip().lower() == "fan fest · day 2", "the title shows the event's name")
    check(game.locator("#tobeat-name").inner_text().strip() == "V1C" and "31,250" in game.locator("#tobeat-score").inner_text(),
          "the title shows the score to beat")

    # 1. every angle, opponent fully out (needs the dev build, where the world is exposed)
    if game.evaluate("() => !!window.__world"):
        game.evaluate("() => { document.getElementById('title').hidden = true }")
        for i in range(6):
            game.evaluate("""(i) => { const n = performance.now();
              window.__world.setPeek({ id: 9000 + i, stage: 1, kind: 'hold', anchor: i, cueAt: n - 500, revealAt: n - 300, hideAt: n + 60000 }) }""", i)
            game.wait_for_timeout(300)
            z = game.evaluate("(i) => { const h = window.__world.headOnScreen(i, innerWidth, innerHeight); return window.__hta.pick(h.x, h.y) }", i)
            check(z == "head", f"angle {i}: a click on the head hits the head (got {z})")
        game.evaluate("() => window.__world.setPeek(null)")
        game.reload(wait_until="networkidle"); game.wait_for_timeout(1000)
    else:
        print("skip angles: not a dev build")

    # 2. a full run
    f0 = game.evaluate("() => window.__hta.feel()")
    game.click("#play")
    t0 = time.time(); shots = []; live_seen = None; centred = None; marked = None
    while time.time() - t0 < 130:
        if game.evaluate("() => window.__hta.mode()") == "end": break
        pk = game.evaluate("() => window.__hta.peek()")
        if pk:
            game.mouse.move(pk["x"], pk["y"])
            game.wait_for_timeout(40)  # a frame, so the view on screen has turned to the aim
            if pk["live"] and pk["left"] > 220:
                game.mouse.down(); game.mouse.up(); game.wait_for_timeout(60)
                shots.append(game.evaluate("() => window.__hta.lastShot()"))
                if marked is None and shots[-1] and shots[-1]["hit"]:
                    # Read the marker's peak (the animation's own keyframe), then keep a frame for a human look.
                    marked = game.evaluate("""() => { const el = document.getElementById('hitmark'); const m = new DOMMatrix(getComputedStyle(el).transform);
                      const a = el.getAnimations()[0]; const peak = a ? Math.max(...a.effect.getKeyframes().map(k => +k.opacity)) : 0;
                      return { x: m.e, y: m.f, w: innerWidth, h: innerHeight, op: peak, running: !!a } }""")
                    game.screenshot(path=os.path.join(os.path.dirname(__file__), "out", "hitmark.png"))
                game.wait_for_timeout(90)
        if pk and centred is None:
            centred = game.evaluate("() => { const m = new DOMMatrix(getComputedStyle(document.getElementById('crosshair')).transform); return Math.abs(m.e - innerWidth / 2) < 1 && Math.abs(m.f - innerHeight / 2) < 1 }")
        if live_seen is None and time.time() - t0 > 20:
            live_seen = board.locator("#live-score").inner_text()
        game.wait_for_timeout(30)
    check(game.evaluate("() => window.__hta.mode()") == "end", f"the run reached the score screen in {time.time() - t0:.0f} s")
    # A headless browser runs at about 9 fps, so the bot's click can arrive after the opponent has
    # started ducking back (the last 110 ms) or is gone. Those misses are fair; every click that
    # arrived while the head was fully out must land.
    out = [s for s in shots if s and s["beforeHide"] is not None and s["sinceReveal"] >= 0 and s["beforeHide"] >= 110]
    late = len(shots) - len(out)
    check(len(out) > 40 and all(s["hit"] and s["picked"] == "head" for s in out),
          f"every click on a head that was out landed on the head ({sum(s['hit'] for s in out)}/{len(out)}; {late} bot clicks came late)")
    check(centred is True, "the crosshair sits in the centre of the screen while the view turns")
    # Playtest notes turned into checks (16 Dec "trade gajelas", 15 Dec "shots land beside the crosshair"):
    f1 = game.evaluate("() => window.__hta.feel()")
    hits = sum(1 for s in shots if s and s["hit"])
    check(f1["marks"] - f0["marks"] == hits, f"every hit drew a hit marker ({f1['marks'] - f0['marks']} markers, {hits} hits)")
    check(bool(marked) and abs(marked["x"] - marked["w"] / 2) < 1 and abs(marked["y"] - marked["h"] / 2) < 1 and marked["op"] > 0.5,
          f"the hit marker lands on the crosshair, in the centre, and is visible ({marked})")
    check(f1["edges"] - f0["edges"] >= 1, f"a trade flushed the screen edge ({f1['edges'] - f0['edges']} times)")
    check(bool(live_seen) and any(c.isdigit() for c in live_seen), f"the board showed the run live ({live_seen!r})")
    score = game.evaluate("() => window.__hta.score()")
    check(game.locator("#end-score").inner_text().replace(",", "").strip().startswith(str(score)[:3]), f"score screen shows {score}")
    beat = game.locator("#end-beat").inner_text()
    want = "You beat V1C by" if score > 31250 else "short of V1C"
    check(want in beat, f"the result card measures the run against the score to beat ({beat!r})")
    tier = game.locator("#end-tier").inner_text().strip().lower()
    check(tier == ("headliner" if score >= 50000 else "pro" if score >= 20000 else "contender" if score >= 5000 else "rookie"), f"the result card names the tier ({tier!r})")

    # 3. initials and save
    for k in "QAE":
        game.locator("#keys button", has_text=k).filter(has_text=k).first.click()
    game.click("#save"); game.wait_for_timeout(600)
    check("QAE" in game.locator("#after").inner_text(), "the confirmation names the player")
    # The take-home card: read the QR off the screen with a real decoder, then open the card it points to.
    game.locator("#qr").screenshot(path=os.path.join(os.path.dirname(os.path.abspath(__file__)), "_qr.png"))
    qr_text = ""
    try:
        import cv2
        img = cv2.imread(os.path.join(os.path.dirname(os.path.abspath(__file__)), "_qr.png"))
        img = cv2.resize(img, None, fx=2, fy=2, interpolation=cv2.INTER_NEAREST)
        for det in (cv2.QRCodeDetector(), cv2.QRCodeDetectorAruco()):
            qr_text = qr_text or det.detectAndDecode(img)[0]
    except ImportError:
        print("skip QR decode: no OpenCV")
    finally:
        os.remove(os.path.join(os.path.dirname(os.path.abspath(__file__)), "_qr.png"))
    shown_link = game.locator("#qr").get_attribute("data-link")
    check(qr_text == shown_link and "/card#1.QAE." in qr_text, f"the QR on the score screen decodes to the card link ({qr_text[:60]!r})")
    cardp = ctx.new_page(); cardp.on("pageerror", lambda e: errors.append("card: " + str(e)))
    cardp.goto(URL + "/card#" + shown_link.split("#", 1)[1], wait_until="networkidle")
    check(cardp.locator("#c-name").inner_text() == "QAE" and cardp.locator("#c-score").inner_text().replace(",", "") == str(score),
          "the card page shows the player's name and score")
    check("fan fest · day 2" in cardp.locator("#c-day").inner_text().lower(), "the card carries the event's name")
    with cardp.expect_download() as dl:
        cardp.click("#c-save")
    png = dl.value.path()
    with open(png, "rb") as f:
        head = f.read(24)
    w, h = int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")
    check(head[:8] == b"\x89PNG\r\n\x1a\n" and (w, h) == (1080, 1920), f"Save image gives a 1080x1920 story PNG ({w}x{h})")
    cardp.goto("about:blank"); cardp.goto(URL + "/card#1.QAE.junk", wait_until="networkidle")
    check(cardp.locator("#broken").is_visible(), "a broken card link says so")
    cardp.close()
    game.click("#next"); game.wait_for_timeout(500)
    check(game.evaluate("() => window.__hta.mode()") == "title", "Next player goes back to the title")
    check("QAE" in game.locator("#today-list").inner_text(), "today's list on the title has the name")

    # 4. the board
    board.wait_for_timeout(500)
    check("QAE" in board.locator("#board-list").inner_text(), "the board lists the saved score")
    # The staff export doubles as a playtest sheet: per-stage hits for this run, and its run number.
    board.keyboard.press("Control+Shift+S"); board.wait_for_timeout(300)
    with board.expect_download() as dl:
        board.click("#csv")
    rows = [l.split(",") for l in open(dl.value.path(), encoding="utf8").read().strip().split("\n")]
    head, qae = rows[0], next((r for r in rows[1:] if r[2] == "QAE"), None)
    ok = qae is not None and head[-7:] == ["s1_hits", "s1_peeks", "s2_hits", "s2_peeks", "s3_hits", "s3_peeks", "run_of_name"]
    if ok:
        per = [int(x) for x in qae[8:14]]
        ok = all(h <= p for h, p in zip(per[0::2], per[1::2])) and sum(per[1::2]) > 0 and qae[14] == "1"
    check(ok, f"the staff CSV has per-stage hits and the run number ({qae[8:] if qae else 'no row'})")
    board.keyboard.press("Escape")
    board.wait_for_timeout(2500)
    check(board.locator("#live").evaluate("e => e.classList.contains('idle')"), "the live panel went back to idle")
    check(board.locator("#replay").is_visible() and board.locator("#replay-name").inner_text() == "QAE",
          "the board replays QAE's best moment")
    cap = board.locator("#replay-cap").inner_text()
    check(" ms" in cap and "headshot" in cap, f"the replay says what made it ({cap!r})")
    slow = False
    for _ in range(40):
        slow = slow or board.locator("#replay-view").evaluate("e => e.classList.contains('slow')")
        board.wait_for_timeout(100)
    check(slow, "the replay goes to slow motion around the shot")

    check(not errors, "no page errors" + (": " + "; ".join(errors) if errors else ""))

    # 5. a phone: no pointer lock, the view holds still, and a tap on a head is the shot
    phone = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    tp = phone.new_page(); tp.on("pageerror", lambda e: errors.append("phone: " + str(e)))
    tp.goto(URL + "/", wait_until="networkidle"); tp.wait_for_timeout(600)
    check(tp.locator("#play").inner_text().strip().lower() == "tap to play", "a phone is asked to tap, not click")
    tp.tap("#play")
    tapped = hit = 0
    t0 = time.time()
    while time.time() - t0 < 40 and hit < 3:
        pk = tp.evaluate("() => window.__hta.peek()")
        if pk and pk["live"]:
            before = tp.evaluate("() => window.__hta.score()")
            # a finger lands a little off the head: still a hit within the tap reach
            tp.touchscreen.tap(pk["x"] + 8, pk["y"] + 6); tapped += 1
            tp.wait_for_timeout(250)
            if tp.evaluate("() => window.__hta.score()") > before: hit += 1
        tp.wait_for_timeout(60)
    check(hit >= 3, f"taps near a head score on a phone ({hit} of {tapped} taps)")
    check(not tp.evaluate("() => !!document.pointerLockElement"), "a phone never locks the pointer")
    phone.close()
    b.close()

print(f"\n{len(fails)} failed" if fails else "\nall ok")
sys.exit(1 if fails else 0)
