# Headline

A 90-second booth game that trains the two habits that win rounds in a tactical shooter:
**crosshair placement** (your aim is already where a head will appear) and **trading**
(when a teammate goes down, you punish the shooter before they hide again).

Anyone can play it with a mouse, or by tapping on a phone, in the time it takes to queue for it:
no install, no account, no tutorial. The title screen is the lesson: an opponent peeking from cover
with a reticle locked on the head.

The look is a cel-shaded rooftop at golden hour: three flat light bands, warm mauve shade instead of
grey, ink outlines, and only the figures in full colour so a head always reads against the site.
The figures are soldiers you can read from the back of the queue (dark helmet, a glowing visor where
the crosshair belongs, a rifle at port arms) and only the head sphere scores as a head.

Everything on top of the 3D view is dressed as a **live broadcast**, because at a booth the player
is the show: a LIVE bug, a lower third that says "Next up · you", a scorebug during the run, a
stinger between stages, and a player card at the end. Ink plates with one cut corner, upright
condensed caps, mono for every measured number; sun yellow only for the action and for headshots,
coral only for the opponent and for LIVE.

**Play:** https://headline-booth.vercel.app · **Board:** https://headline-booth.vercel.app/board (open it in the same browser, ideally on a second screen)

**Demo video (1:59):** https://youtu.be/hT3MTGGZrtY

## How a run goes

| | Stage | What changes |
|---|---|---|
| 1 | **Hold** (30 s) | Faint rings show the six angles. Rest your crosshair on one; click when they peek. |
| 2 | **Trade** (30 s) | A teammate runs in and gets tagged. The shooter shows for a moment: trade them. |
| 3 | **Clutch** (30 s) | Faster peeks, no rings. Footsteps, panned left or right, tell you which side. |

Scoring rewards the habit, not just the click: head over body, a bonus when your crosshair was
already on the angle at the reveal (**pre-aimed**), a bonus for a trade, speed inside the window,
and a streak multiplier up to x4. Every shot kicks the crosshair open; a hit draws a marker on it (yellow for a head), and when a
teammate goes down the screen edge flushes red. All of it lives in the overlay: the 3D view never moves
at the moment of a shot. The score screen turns that into a skill card: median reaction,
pre-aim rate, headshot rate, trades won, accuracy, best streak, under a tier
(Rookie, Contender, Pro, Headliner).

## The score to beat

The previous edition's winning booth game let visitors go up against Cloud9 pros, and many played
again. Headline makes that a setting: on the board's staff panel, staff enter a name and a
score (a pro who stopped by, or the house). From then on the title shows **To beat HOUSE 31,250**, the
result card says "You beat HOUSE by 7,600." or "12,400 short of HOUSE.", the board pins the target above
today's top ten and marks every row that beat it, and the ticker counts how many players have.
With no target set, today's leader is the one to beat. The name is cleaned the same way as initials
(letters and digits, 2 to 12), so nothing odd reaches the big screen.

## The big-screen moment

When a player saves, the second screen replays **their best shot of the run** in the same 3D site:
the footsteps, the camera pushing in on the angle like a kill-cam, slow motion from the reveal to
the shot, and their own crosshair path on top, captioned with what made it ("212 ms · pre-aimed ·
headshot · trade"). It loops until the next player saves, so the queue has something to watch.
The game records only the crosshair path and the peek timings (about 3 KB), and the board
re-simulates the moment. That means no video and no network. Before the first save of the day the
board plays a demo moment, a real run recorded by the same code, so the big screen is never empty.

The scorecard ends with one line of coaching from the player's own numbers, the habit that would
add the most points next time ("Park your crosshair where the head will be before they peek").

**A card to take home.** After saving, the score screen shows a QR code. The phone camera opens the
player's card: initials, tier, score, rank that day, the six numbers and the coaching line, with a
share button and a "Save image for your story" button that draws a 1080x1920 PNG on the phone itself. The whole card rides in the link's `#fragment` (about 80 characters), so the booth
needs no server and no Wi-Fi, and the fragment never leaves the phone. The QR encoder is about 250
lines in the repo with no dependency; the e2e reads the code off the screen with OpenCV and opens
the card it points to. On a touch screen, where the player already holds the phone, the code
becomes an "Open your player card" button.

## Built for a booth, not a browser tab

- **Two screens, no network.** The game and the leaderboard (`/board`) run in the same browser
  profile and talk over `BroadcastChannel`; scores live in IndexedDB. After one online visit a
  service worker keeps both working with the cable unplugged.
- **Live second screen.** While someone plays, the board shows their score and stage in real time,
  then flashes their row when they save.
- **Mouse-only initials.** A 3-letter picker with a name filter (digit swaps included), so nobody
  needs a keyboard and nothing rude reaches the big screen.
- **Never stuck.** Nobody touches the score screen for 30 s: the score is saved as `FAN` and the
  next player gets a fresh title. 20 s idle on the title: attract mode, where the game plays
  itself with a bot until someone clicks.
- **Clean reset.** One page, one frame loop. Every wait is a deadline checked in the loop, never
  a `setTimeout`, so nothing from one player leaks into the next. The 3D site is built once and
  reused; a run allocates no GPU objects.
- **Staff panel.** `Ctrl + Shift + S` on the board: name the event (text only, no logos; it shows on
  the board, over the title and on the take-home card), remove a name, export the day as CSV, clear
  the day. Changes show on every screen at once. The CSV doubles as a playtest sheet: hits and opponents
  per stage for every run, and which run of the day it was for those initials, so a first run and a second
  run sit side by side.
- **No assets to license.** Every sound is synthesised with WebAudio. The site, the figures and
  the type are original or open source (Barlow Condensed and JetBrains Mono, both OFL).

## Proof it holds up

`npm test` runs ten suites (79 tests); the browser checks run against a real GPU through ANGLE. axe finds 0 issues on every page at desktop and phone size, and Lighthouse on the live site gives accessibility, best practices and SEO 100 (18 Dec 2026).

| Check | What it proves |
|---|---|
| `tests/session.test.ts` | Timing of the run, determinism per seed, scoring, streaks, a frozen tab. |
| `tests/site.test.ts` | Every angle is fair: the head is in plain view when out, hidden behind cover when in, and the opponent stands on something and inside nothing. |
| `tests/soak.test.ts` | 500 runs back to back by five kinds of player, from idle to perfect: every run ends on time, every number on the scorecard is real, better play always scores higher. |
| `tests/highlight.test.ts` | The best moment is picked in the right order, cut and timed correctly, scrubbing out of order gives the same frame every time, and junk from storage is rejected. |
| `tests/coach.test.ts` | The coaching line picks the habit a coach would fix first and is never empty. |
| `tests/tobeat.test.ts` | The score to beat: what staff type is cleaned or refused, the beat line reads right when ahead, level or short, and the tiers are ordered. |
| `tests/board.test.ts`, `tests/card.test.ts` | Daily ranking, the name filter, the playtest CSV, the take-home card link (round trip, size, rejects), and the QR encoder (version, format word). |
| `tests/guards.test.ts` | Playtest notes as checks that fail the build: the shot feel never moves the 3D view (the bug that once put shots beside the crosshair), overlay animations touch only opacity and transform and all have a reduced-motion path, a trade always flashes on screen, text a player reads uses typographic apostrophes, no font weight is asked for that is not shipped, the board's live panel can never restyle the LIVE dot, the replay fills its frame, and the score to beat is on every screen. The guards read the CSS from disk, after we found that a `?raw` CSS import is empty under Vitest. Breaking a guard turns it red (mutation-checked). |
| `tests/spikes.test.ts` | The soak-only slow-frame log: matching each slow frame to the browser's evidence of its cause, and staying bounded. |
| `e2e/play_e2e.py` | The real pages: every angle can be hit, a full run, initials, save, the QR read back with OpenCV and the card it opens, title, the board updating live, the replay of the player's best moment, a phone run by tapping, the shot feel (every hit draws a marker on the crosshair; every trade flashes the screen edge), and the score to beat from the staff panel to the title, the board and the result card. |
| `e2e/shots.py` | A visual audit: every screen (title, stinger, scorebug, trade, result, saved) at 15 sizes from a 360 px phone to a TV, split screens included, plus the board at five sizes and on a TV turned portrait; it fails on anything wider than the screen or any button cut off, and the pictures are looked at before a release. |
| `e2e/offline_e2e.py` | On a production build: one visit caches every page and asset; the game and board start with the network off; after a deploy a cached page never points at missing files; a browser still on the first cache recovers by itself. |
| `e2e/soak.py` | The booth day: a bot plays 500 full runs in one page through the real score screen, idle save and title, logging memory, frame times and GPU objects after every reset. |

### Soak result

![500 runs in a row: heap after each reset returns to the same floor, frame time flat](docs/soak.svg)

500 full runs back to back in one page took 61.9 minutes at 20x game speed, with real frame times. They ran
against the live production build (`95a502e`, https://headline-booth.vercel.app) on an integrated AMD Radeon GPU,
with the board open alongside and receiving every save and every replay. Before each heap sample the page
collects garbage (the board too), so the number is what the page keeps, not how much garbage was waiting for the next sweep.
Every frame over 50 ms, on any screen, is logged with its cause ([`docs/soak-spikes.md`](docs/soak-spikes.md)).

| | Result |
|---|---|
| Runs finished, page errors | 500 of 500, 0 errors |
| JS heap after collection, every run | 5.2–6.1 MB from the first run to the last: nothing accumulates |
| GPU objects after every reset | 92 geometries, 9 textures, 11 shader programs, 124 scene objects, identical in all 500 runs |
| Frame time | median p95 17.8 ms, p99 18.3 ms (60 Hz display) |
| Slow frames | none over 50 ms on any screen in 500 runs (worst 45 ms in play). An earlier soak had 11; an instrumented soak found no game cause for those and found a 50–91 ms score-screen stall, after about one save in four, from the QR encoder instead, now 13–16× faster ([`docs/soak-spikes.md`](docs/soak-spikes.md)). |
| Reset between players | median 0.3 ms, worst 1.0 ms |
| Board heap through 500 saves and replays, after collection | 5.1–5.3 MB |

The summary, including the heap floor for each block of 50 runs, is in [`docs/soak-summary.json`](docs/soak-summary.json). To reproduce them, run
`URL=<site> python e2e/soak.py 500 20`, then `python e2e/soak_chart.py`.

After the shot-feel update (18 Dec 2026) a 100-run soak on the live build gave the same picture: 0 page errors,
0 frames over 50 ms (worst 43.4 ms), heap 5.5–5.8 MB, the same 92 geometries, 9 textures and 11 programs in every run
([`docs/soak-summary-2026-12-18.json`](docs/soak-summary-2026-12-18.json)).

After the v3 redesign (18 Dec 2026), 60 runs on the live build: 0 page errors, heap 5.8–6.2 MB, the same 124 geometries
(the new soldiers), 9 textures and 11 programs in every run, worst frame during play 37.7 ms. Two frames went over
50 ms, both on the first score screen of the page's life while the board took its first save; none during play.
The first v3 soak had caught a shader compiling mid-run the first time a figure appeared, so the world now compiles
every shader at load ([`docs/soak-summary-2026-12-18-v3.json`](docs/soak-summary-2026-12-18-v3.json)).

## Why these rules

The drill is built around what separates good players from fast ones. Raw reaction time is hard
to train; where your crosshair waits is a habit you can build. A pre-aimed player only needs a click, so the game pays
for where your crosshair was at the reveal, and stage 3 removes the rings so you have to remember
the angles and listen for the side. Trading is the team half of the same habit: the window after
a teammate dies is when the shooter is exposed.

Two bugs found by the tests shaped the code. A wrong direction on one angle once put the
opponent inside its own cover, where no click could land; the site is now plain data
(`src/game/site.ts`) checked by `tests/site.test.ts`. On a slow PC the hit test used the last
frame drawn, so a head that had just appeared could not be hit; picking now poses the opponent
for the exact moment of the click.

Playtest notes become checks, not reminders. "Shots land beside the crosshair" (15 Dec) and "the trade
is unclear" (16 Dec) each have a guard in `tests/guards.test.ts` that fails the build if the fix is undone.

## Run it

```bash
npm install
npm run dev            # game on http://localhost:5173, board on /board
npm test               # unit, site and soak suites
npm run build && npx vite preview --port 5181
python e2e/play_e2e.py [URL]      # needs: pip install playwright && playwright install chromium
python e2e/offline_e2e.py [URL]   # production build only: the offline cache and deploy upgrades
python e2e/soak.py 500 20
```

### At the booth

1. Open the game and `/board` once while online (this installs the offline cache).
2. Game screen: `chrome --kiosk --app=https://<host>/`.
3. Board screen: `chrome --kiosk --app=https://<host>/board` in the same Chrome profile.
4. Unplug the network if you like; both keep working and stay in sync.

## Working in WebStorm

The repository carries what the IDE needs, so a clone opens ready to run:

- **Run configurations** (`.idea/runConfigurations/`): dev server, build, unit tests, e2e on the local GPU,
  e2e against the live site, and the 500-run soak.
- **Inspection profile** (`.idea/inspectionProfiles/Project_Default.xml`). A full inspection pass, what it found
  and what changed, is in [`docs/inspections.md`](docs/inspections.md): 72 findings to 53, every one left
  explained. It is also how the service worker got a real type check (`tsconfig.sw.json`, run by `npm run check`).

## Junie through JetBrains Air

Twice, Junie, run through the Air CLI, worked on this repository as an independent second agent. Each time
it had a clean checkout, no secrets and a narrow brief.

- **A code review of ten commits** ([`docs/junie-review.md`](docs/junie-review.md), unedited, with our
  verdict on each finding). Two real bugs our tests had missed (fonts not cached for offline use, walk-away
  `FAN` counted as one player) are fixed, with tests that fail on the old code.
- **An investigation of the soak's slow frames** ([`docs/soak-spikes.md`](docs/soak-spikes.md)). It
  ranked the causes and added soak-only instrumentation. The instrumentation exposed a QR-encoder
  stall, now 13–16× faster.

The project guidelines Junie reads are in [`.junie/guidelines.md`](.junie/guidelines.md). The full story
of how the game was built with agents, and what each tool did, is in [`AI_SHOWCASE.md`](AI_SHOWCASE.md).

## Project layout

```
src/core/session.ts   the run: stages, peeks, scoring, streaks (pure, seeded, tested)
src/core/board.ts     ranking, days, name filter, CSV (pure, tested)
src/game/site.ts      the site as data: cover boxes, the six angles, peek motion
src/game/world.ts     Three.js scene built from site.ts, picking, figures, lights
src/game/audio.ts     synthesised sound, footsteps panned to the angle
src/core/highlight.ts the best moment: pick, cut, slow motion, crosshair path (pure, tested)
src/core/coach.ts     one line of coaching from the scorecard (pure, tested)
src/core/card.ts      the take-home card packed into a link (pure, tested)
src/core/qr.ts        QR encoder, byte mode, level M, versions 1–10 (tested)
src/card/             the phone page that unpacks the card
src/board/            the second screen, its store, and the best-moment replay
src/main.ts           one frame loop: title, attract, run, score screen
```

## Licence

MIT, see [LICENSE](LICENSE). A hackathon entry, not affiliated with or endorsed by Cloud9 or JetBrains. Not affiliated with Riot Games or any game publisher: no names, maps,
art or sounds from any existing game are used.
