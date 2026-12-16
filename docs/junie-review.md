# Review: last 10 commits (16959a0^..HEAD)

> Written by **Junie 26.12.2**, run through **JetBrains Air CLI 3.2.0** on the AI Ultimate licence
> (16 Dec 2026, session `session-261216-090826-1wx6`, about 1 minute, 21 + 48 model calls, about US$1.28 of credit).
> It ran in a clean git worktree with no `.env` file and no `node_modules`, and was told to write this one file only.
> Its text below is unedited. The verification at the end was done by hand afterwards.

Scope: correctness only (logic, races, offline/service worker, CSV export, tests that hide a bug).
No source file was changed. Line numbers refer to HEAD (970f66e).

Commits reviewed: 16959a0, f0670bf, 71b12ef, cc128b2, 921c2d7, 2e84ecc, 59ffd40, d723a7f, 1501073, 970f66e.
f0670bf and 59ffd40 only touch docs and soak artefacts: nothing to report.

## Findings

### 1. Slow network: the fresh page is never stored, so the booth stays on a stale page (regression in d723a7f)

- Where: `public/sw.js:64-74`, specifically `ev.waitUntil(...)` at `public/sw.js:68`.
- Scenario: booth Wi-Fi is slow, and the HTML takes more than `NET_TIMEOUT_MS` (3 s).
  1. `Promise.race` resolves with `null` from the timeout, `cache.match(key)` hits, and `networkFirst` returns the cached page. The promise passed to `respondWith` settles, and with it the event's last extend-lifetime promise.
  2. The network response arrives later. The `.then` calls `ev.waitUntil(...)` on an event that is no longer dispatching and has no pending promises. Per the Service Worker spec (and Chromium: "The event handler is already finished and no extend lifetime promises are outstanding") this throws `InvalidStateError`.
  3. The throw is swallowed by the `.catch(() => null)` on line 71, so `cache.put` never runs.

  Result: as long as the network stays slower than 3 s, every load serves the old cached page and the cache is never refreshed, so a new deployment never reaches the booth. Before d723a7f the plain `cache.put(...)` call was fire-and-forget and usually completed while the page was still loading its assets. Wrapping it in `waitUntil` made it fail every time on this path.
- Fix direction: call `ev.waitUntil(net)` (or a promise that covers the put) synchronously in the fetch handler or at the top of `networkFirst`, while the event is still active. Do not call it inside the late `.then`.
- Confidence: high (~80%). Spec-defined behaviour; not reproduced in a browser here.
- Test gap: `e2e/offline_e2e.py` only covers "network fast" (line 84) and "network off" (lines 87-91), never a response slower than the timeout, so this path is not exercised.

### 2. "One online visit is enough" is false for fonts: woff2 files referenced from CSS are never precached

- Where: `public/sw.js:27` (only `src=`/`href=` in the HTML is scanned). The game, board and card all import `@fontsource/*` CSS (`src/main.ts:1-4`, `src/board/main.ts:1-4`, `src/card/main.ts:1-4`). Vite emits those fonts as `/assets/*.woff2`, referenced only from the bundled CSS.
- Scenario: fresh kiosk profile, one online visit to `/`, then the cable is unplugged.
  1. The worker is registered on `load` (`src/sw-register.ts:4`). The fonts were already requested before it controlled the page, so `cacheFirst` never saw them, and `precache()` does not find them in the HTML.
  2. Offline, the next start gets a network error for every woff2 and falls back to system fonts. Vercel's default `max-age=0, must-revalidate` for static files means the HTTP cache cannot serve them offline either.

  The game still starts, but the title, HUD and board render in the wrong typeface and with different metrics. The same applies to any asset that is referenced only from JS or CSS (for example a future lazy `import()` chunk).
- Confidence: medium (~65%). Depends on Vite not inlining the woff2 files (they are well above the 4 KB inline limit) and on Vercel's default caching.
- Test gap that hides it: `e2e/offline_e2e.py:79-80` derives "all assets it uses" with the same HTML-only regex as the worker, so it can never notice a missing CSS-referenced asset. Also, the offline check (lines 87-89) runs after a second online load (line 84), when the fonts have already been cached by `cacheFirst`. The test therefore proves "two visits", not "one".

### 3. A failed install leaves new HTML without its assets in the live cache (in-place upgrade, cc128b2)

- Where: `public/sw.js:22-29`. Each page is `cache.put` into `headline-v2` (line 26) before `cache.addAll(assets)` (line 29). The cache name is shared with the worker that is currently active (the "upgraded in place" design).
- Scenario: a deployment changes `sw.js` (as d723a7f did) while keeping `CACHE = "headline-v2"`.
  1. The booth browser installs the new worker. It stores the new `/`, `/board` and `/card` HTML, then `addAll` fails: Wi-Fi drops mid-install, or another deployment lands between the HTML fetch and the asset fetch, so a hashed name returns 404.
  2. The install is rejected and the old worker stays active, but the shared cache now holds the new HTML pointing at `/assets/*-NEWHASH.js` files that were never stored.
  3. The next offline (or >3 s, see finding 1) start serves that HTML from cache, the module requests fail, and the result is a bare page with no game. This is exactly the failure the `headline-v1` migration (lines 42-46) was written to recover from.
- Fix direction: fetch everything first, then write. Or precache into a temporary or versioned cache and swap it in on `activate`.
- Confidence: medium (~50%). Needs a network failure or a deployment inside the install window, which is plausible on booth Wi-Fi.

### 4. `run_of_name` counts different people as one player (1501073)

- Where: `src/core/board.ts:76-82` keys the run counter on `e.name`. Names are not unique:
  - Every unattended score screen is saved as `FAN` (`src/main.ts:695`, `src/main.ts:498`).
  - Blocked names all become `???` (`src/core/board.ts:65`).
  - Different players can share initials.
- Scenario: during a booth day, 20 visitors walk away without typing initials. The export shows `FAN` with `run_of_name` 1…20, and the question the column exists to answer ("did the second run beat the first?", `src/core/board.ts:69-70` and the README) gets 19 false "repeat runs". The same happens for `???` and for two different `SAM`s. Staff removals (`removeEntry`) and "reset day" also renumber earlier runs after the fact, so two exports of the same day can disagree.
- Fix direction: leave `run_of_name` empty for `FAN` / `???` / `___`, or key the counter on something per player rather than per name. Either way, document that it is a heuristic.
- Confidence: high (~90%) that the column is wrong for those names. The impact is on playtest analysis, not gameplay.
- Test gap: `tests/board.test.ts:52-66` covers only one distinct name played twice. Neither the test nor `e2e/play_e2e.py:146` (which asserts `run_of_name == "1"` for a single fresh run) includes a default or blocked name.

### 5. Manifest and icon are cache-first forever

- Where: `public/sw.js:16` together with `public/sw.js:98`. `/icon.svg` and `/manifest.webmanifest` go through `cacheFirst`, whose comment (lines 83-84) relies on hashed, immutable names. These two files are not hashed.
- Scenario: a deployment changes the icon or the manifest (name, colours, start URL). Every browser that already installed `headline-v2` keeps serving the old copy, with no expiry, until someone bumps `CACHE`. Re-running install for a changed `sw.js` refreshes them through `addAll`, but a normal deployment that leaves `sw.js` unchanged never does.
- Fix direction: serve `EXTRA` network-first, like the pages.
- Confidence: high (~85%) on the behaviour; low impact.

### 6. Tempo change makes same-day scores incomparable if deployed mid-event (2e84ecc)

- Where: `src/core/session.ts:33-37`. Windows, cue leads and gaps all grew. A stage now has roughly 10 peeks instead of roughly 14 (stage 1: about 2.0 s per cycle before, about 2.95 s now), and the speed bonus is scaled by the longer window (`src/core/session.ts:263-265`).
- Scenario: the build is deployed while a booth day is running. Entries saved before the deployment had more peeks and therefore a higher score ceiling. They stay on the same day's leaderboard (`top`, `rankOf`) and in the CSV with nothing to tell them apart.
- Not a code bug in isolation, but a real ranking-fairness issue for the event.
- Fix direction: deploy between days, or store a tempo or version field on `Entry`.
- Confidence: high on the arithmetic; whether it matters depends on deployment timing.

## Checked, no bug found

- Per-stage counters (`src/core/session.ts:222`, `:280`). They use the peek's own stage. A peek cannot outlive its stage (scheduling at line 207, and the current peek is resolved before the stage-end branch), so the stage sums always equal `peeks` and `hits`.
- CSV per-stage columns. Hit/peek order and empty cells for old entries are correct, and names cannot contain commas (alphabet, `_`, `?` only).
- Title lock-on (`src/main.ts:235-241`, `:713-718`).
  - `resetRunUi` clears the fake peek and the zoom on every path into a run or attract mode.
  - `World.update` restores `baseFov` when the zoom is released (`src/game/world.ts:698-702`).
  - Peek id `-1` is never scored: on the title a click calls `startRun` instead of `fire`, and the fake peek is cleared before any session exists.
- Toon materials. `RAMP` is created once at module level and the materials only at construction, so a run allocates no GPU objects.
- Soak `gc()` (921c2d7). The frame quantiles are computed before the pause, and the frame list is reset in `soakNext`, so the pause is not counted as a frame.
- `activate` migration from `headline-v1`, `pageKey` for `/index.html` and `/board.html` with Vercel `cleanUrls`, and redirect handling for navigation requests. These look correct.
- `e2e/play_e2e.py` URL argument handling (71b12ef).

## Verification

- Done by reading the diffs and the current code only.
- `npm test` could not be run: `vitest` is not installed in this worktree (`node_modules` is missing), and installing it was outside the "write one file only" scope.
- No browser run was made for findings 1-3.


## Verification by hand (after the review)

Each finding was checked against the code, then against a browser where a browser can show it.
`e2e/offline_e2e.py` was extended so the two service-worker paths are tested, and it was run against the build before and after the fix.

| # | Finding | Verdict | Evidence | Action |
|---|---|---|---|---|
| 1 | Late `waitUntil` after the 3 s timeout loses the cache refresh | **Not reproduced in Chromium.** Correct per the spec, but Chrome still accepts the late call. | New check "slow network: the late response still refreshes the cached page" passes on the old worker and on the new one. | Kept the fix anyway: `waitUntil` is now registered while the event is active, and the copy is cloned before the page gets the body. This is spec-conformant, so it holds in browsers that enforce the rule. |
| 2 | Fonts referenced only from CSS are never precached | **Confirmed.** | The extended check fails on the old worker (13 woff2 files missing after one visit) and passes on the new one. | `precache()` now scans the bundled CSS for `url(/assets/...)`. The test no longer reuses the worker's HTML-only regex. |
| 3 | Failed install leaves new HTML without its assets in the shared cache | Plausible, not reproduced (needs a network drop mid-install). | Code reading. | Not changed yet: noted for a versioned-cache install. |
| 4 | `run_of_name` counts `FAN` / `???` / blank as one player | **Confirmed.** | Code reading, and a new unit test. | Those names get no run number. New test in `tests/board.test.ts`. |
| 5 | Icon and manifest are cache-first forever | Correct, low impact. | Code reading. | Not changed: a manifest change bumps `CACHE`. |
| 6 | Tempo change mid-event makes same-day scores incomparable | Correct, operational. | Arithmetic. | Deploy between event days. Noted in the handoff. |

Two of six findings were real bugs that our own tests had missed. One was right on paper but wrong for the browser the booth runs.
