# Hold the Angle

A 90-second booth game that trains the two habits that win rounds in a tactical shooter:
**crosshair placement** (your aim is already where a head will appear) and **trading**
(when a teammate goes down, you punish the shooter before they hide again).

Anyone can play it with a mouse in the time it takes to queue for it: no install, no account,
no tutorial. The first target explains itself.

**Play:** https://hold-the-angle.vercel.app · **Board:** https://hold-the-angle.vercel.app/board (open it in the same browser, ideally on a second screen)

## How a run goes

| | Stage | What changes |
|---|---|---|
| 1 | **Hold** (30 s) | Faint rings show the six angles. Rest your crosshair on one; click when they peek. |
| 2 | **Trade** (30 s) | A teammate runs in and gets tagged. The shooter shows for a moment: trade them. |
| 3 | **Clutch** (30 s) | Faster peeks, no rings. Footsteps, panned left or right, tell you which side. |

Scoring rewards the habit, not just the click: head over body, a bonus when your crosshair was
already on the angle at the reveal (**pre-aimed**), a bonus for a trade, speed inside the window,
and a streak multiplier up to x4. The score screen turns that into a skill card: median reaction,
pre-aim rate, headshot rate, trades won, accuracy, best streak.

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
- **Staff panel.** `Ctrl + Shift + S` on the board: remove a name, export the day as CSV, clear
  the day. Changes show on every screen at once.
- **No assets to license.** Every sound is synthesised with WebAudio. The site, the figures and
  the type are original or open source (Barlow Condensed and JetBrains Mono, both OFL).

## Proof it holds up

`npm test` runs four suites; the browser checks run against a real GPU through ANGLE.

| Check | What it proves |
|---|---|
| `tests/session.test.ts` | Timing of the run, determinism per seed, scoring, streaks, a frozen tab. |
| `tests/site.test.ts` | Every angle is fair: the head is in plain view when out, hidden behind cover when in, and the opponent stands on something and inside nothing. |
| `tests/soak.test.ts` | 500 runs back to back by five kinds of player, from idle to perfect: every run ends on time, every number on the score card is real, better play always scores higher. |
| `e2e/play_e2e.py` | The real pages: every angle can be hit, a full run, initials, save, title, and the board updating live. |
| `e2e/soak.py` | The booth day: a bot plays 500 full runs in one page through the real score screen, idle save and title, logging memory, frame times and GPU objects after every reset. |

### Soak result

_Filled in from `e2e/out/soak.json` after the 500-run soak._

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

## Run it

```bash
npm install
npm run dev            # game on http://localhost:5173, board on /board
npm test               # unit, site and soak suites
npm run build && npx vite preview --port 5181
python e2e/play_e2e.py # needs: pip install playwright && playwright install chromium
python e2e/soak.py 500 20
```

### At the booth

1. Open the game and `/board` once while online (this installs the offline cache).
2. Game screen: `chrome --kiosk --app=https://<host>/`.
3. Board screen: `chrome --kiosk --app=https://<host>/board` in the same Chrome profile.
4. Unplug the network if you like; both keep working and stay in sync.

## Project layout

```
src/core/session.ts   the run: stages, peeks, scoring, streaks (pure, seeded, tested)
src/core/board.ts     ranking, days, name filter, CSV (pure, tested)
src/game/site.ts      the site as data: cover boxes, the six angles, peek motion
src/game/world.ts     Three.js scene built from site.ts, picking, figures, lights
src/game/audio.ts     synthesised sound, footsteps panned to the angle
src/board/            the second screen and its IndexedDB + BroadcastChannel store
src/main.ts           one frame loop: title, attract, run, score screen
```

## Licence

MIT, see [LICENSE](LICENSE). Not affiliated with Riot Games or any game publisher: no names, maps,
art or sounds from any existing game are used.
