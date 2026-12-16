# Slow-frame spikes in the booth soak

The soak (`e2e/soak.py`, 500 runs, speed 20, Chromium on an AMD Radeon integrated GPU through ANGLE
D3D11, 61.9 minutes, on a shared Windows laptop with other programs open) logged 11 runs with a frame
over 50 ms. This note analyses what that soak can and cannot tell us, ranks the candidate causes,
describes the soak-only instrumentation added to tell them apart, and says what result in the next
soak would confirm or rule out each one.

## What the existing data shows

Source: `e2e/out/soak.csv` and `e2e/out/soak.json`, both from the same soak.

- **Which runs.** 11 runs had a frame over 50 ms, but run 1 is one of them, so they are not all
  inside runs 104 to 296. The 11 are run 1 (54.5 ms), then 104 (151.4), 153 (120.6), 158 (80.2),
  188 (142.3), 243 (138.6), 246 (154.1), 253 (146.5), 258 (153.1), 280 (154.1) and 296 (104.9).
  Run 133 came close, at 47.3 ms.
- **How long.** The spikes fall into two groups. Seven of the ten inside the window are 138 to
  154 ms, and two are exactly 154.1 ms. The rest are 80, 105 and 121 ms. Smaller stalls of 25 to
  50 ms continue through all 500 runs (21 runs), for example 327 (32.8), 372 (36.8) and a group in
  runs 430 to 445. So the large spikes stop after run 296, but small stalls never do.
- **When, in wall-clock time.** A run took about 7.4 s, so runs 104 to 296 cover roughly minutes 13
  to 37 of the soak. The last 25 minutes had no large spike.
- **Everything else stayed steady.** p95 was 17.5 to 18.1 ms in every run and p99 never went above
  20 ms. Heap after the forced `gc()` was 5.2 to 5.9 MB. From run 1 on, every run ended with
  geometries 91, textures 9, programs 11 and 123 scene objects.
- **The spikes cost points.** 6 of the 10 spike runs inside the window are in the bottom 15 % of all
  scores (score percentiles 0, 1, 1, 3, 7 and 14). If spikes had nothing to do with score, the chance
  of that is about 0.1 %. At speed 20, a 150 ms stall freezes 3 s of game time: the bot fires late and
  the peek gets away. So at least those six stalls happened **during a stage while a peek was live**,
  not during the countdown, the score screen or the title. The other four (153, 246, 258 and 296,
  percentiles 39 to 63) probably fell where no peek was live.
- **What a "frame" means here.** It is the gap from one rAF start to the next, recorded only in
  `run` mode. The gap includes the previous frame's work and anything else that happened before the
  next rAF: other tasks, GC, back-pressure from the GPU process, and the OS not scheduling Chromium.
  The score screen, the save and the title are not measured. The forced `gc()` in `soakRecord` is
  excluded.
- **Within a run, nothing is recorded.** We only have each run's worst frame. We don't know where in
  the run it happened, or whether a run had more than one spike.
- **Don't use the summary in `e2e/out/soak_log.txt`.** It does not match `soak.csv` and `soak.json`:
  it says 56.5 min, 39 geometries, 9 programs, worst 73.1 ms and heap 7.1 → 11.4 MB, where this soak
  has 61.9 min, 91 geometries, 11 programs, worst 154.1 ms and heap 5.6 → 5.8 MB. It comes from an
  earlier soak, probably of an older build. Only the CSV and JSON were used here.

## Candidate causes, ranked

### 1. Host contention: the laptop was busy with something else

- **For:**
  - The spikes come in one 24-minute window of wall-clock time, then stop for the last 25 minutes,
    even though the page does the same thing every run. Nothing in the page grows or changes around
    run 104 or run 296.
  - Most spikes are a similar size (about 140 to 154 ms). That fits a fixed-cost outside event, such
    as a scheduled scan, an indexer, a sync client or a GPU power-state change on an integrated GPU
    that shares memory and power with the CPU. It fits less well with game logic, which varies.
  - p99 never moved, heap and GPU objects were flat, and the soak is known to have run alongside
    other programs.
- **Against:**
  - There is no host-side data at all, so this is an inference from the pattern.
  - Small stalls (25 to 50 ms) also happen outside the window, so some jitter exists independently.

### 2. The GPU process and the board page

The board runs a second `World` (a second WebGL context with a replay animation loop that never
stops) in another tab of the same browser. Both tabs share the one GPU process and the one D3D11
device on an integrated GPU.

- **For:**
  - The game's rAF can stall when the GPU process is backed up, even if the game's own JavaScript
    is fast.
  - The board does more work than at a real booth. At speed 20, the 250 ms `live` throttle is
    counted in game time, so the board gets a `live` message about every 12.5 ms of real time.
  - On every save, the board re-reads every IndexedDB entry and rebuilds a staff list that grows to
    500 rows. It also restarts the replay for each highlight, and refreshes every 15 s anyway.
- **Against:**
  - The board's JavaScript runs in its own renderer process (as long as Chromium did not merge the
    two tabs into one), so it cannot block the game's main thread.
  - The board's work grows with every run and happens on every run. The spikes appear in only 10 of
    the 193 runs between 104 and 296, and stop after 296.
  - The board's heap stayed flat.
  - The save-time work happens during the game's score screen, which isn't measured. Yet the score
    evidence puts at least six spikes in the middle of a stage. Only the board's 15 s refresh or the
    replay loop could land there.

### 3. GC pause in the game page

- **For:**
  - V8's major collections are occasional and don't line up with runs.
  - The page allocates on every hit: `feed`/`pop` HTML strings and nodes, event arrays and template
    strings.
  - Three times per run (`showEnd`, `save` and `renderToday`), it reads every stored entry, from 1 up
    to 500.
  - Heap is only sampled after a forced collection, so it says nothing about pauses during a run.
- **Against:**
  - The live heap is about 6 MB. Scavenges take about 1 ms, and a full mark-compact of 6 MB with
    concurrent marking takes a few ms, not 150.
  - Garbage per run keeps growing to the end, yet the spikes stop at run 296.
  - p99 is flat.

### 4. Work at the run boundary in the game page

`renderToday()` reads IndexedDB and rebuilds the HTML. It is started on the title screen, and the
next run starts on the very next title frame, so the result arrives in the first frames of the new
run.

- **For:** This is the only measured frame that can contain work from between runs.
- **Against:**
  - Those first frames are the countdown, when no peek is live, so it can't explain the low scores.
  - Its cost grows with the number of entries, but the spikes stop.
  - `resetMs` is at most 0.9 ms.

### 5. Shader compile or GPU pipeline creation

- **For:**
  - It is the likely cause of **run 1's 54.5 ms**. three.js compiles a program the first time a
    material or variant is drawn (for example the first burst or hit flash), and ANGLE translates the
    shader and the driver compiles it at that first draw.
  - Nothing warms the shaders up beforehand.
- **Against, for runs 104 to 296:**
  - `programs` is exactly 11 at the end of every run from run 1 on.
  - Nothing in `src/` calls `compile()` or `dispose()`, so three.js never builds a program after run
    1.
  - A driver-level recompile would be invisible to three.js, but would be expected early in the
    soak, not in a window in the middle of it.

### 6. Timer catch-up from the speed multiplier

- **For:**
  - At speed 20, every real millisecond of a stall is 20 ms of game time. The next frame then
    processes it all: the session's catch-up loop (up to 64 steps), a late bot shot, escapes, pops,
    feed lines and banners.
  - This is why a stall costs points.
- **Against:**
  - It is a consequence of a stall, not a cause. It needs a first stall to catch up from.
  - Each event costs microseconds, `dt` is clamped to 50 ms of game time, and p99 is flat.
  - Nothing in the loop scales with elapsed time beyond the number of events due.

## What changed

All of it only runs in a soak. Without `?soak`, `frame()` checks two `if (SOAK)` branches on a
constant, and no observer, timer or extra per-frame read exists. A run still creates no GPU objects.

- **`src/core/spikes.ts`** (pure, tested in `tests/spikes.test.ts`):
  - `SpikeLog` holds the spikes and the evidence, and matches them by time overlap. The browser
    delivers observer entries late and in no fixed order relative to the frame that saw the gap, so
    whichever side arrives second looks for the other.
  - `loafEvidence` sums up a long-animation-frame entry.
  - Both are capped: 2000 spikes, 8 pieces of evidence per spike, the last 64 pieces of evidence kept.
- **`src/main.ts`** watches every frame over `SPIKE_MS` (50 ms) in **any mode** (`run`, `end`,
  `title`), not just `run`. It skips the gap that holds the soak's own forced `gc()`, and stops when
  the soak closes. Each spike is pushed to `window.__soak.spikes` with these fields:

  | field | meaning |
  |---|---|
  | `run` | soak run number; the score screen and title after a run keep its number |
  | `ms`, `start`, `end`, `at` | the gap (rAF to rAF), its `performance.now()` bounds, and its start in epoch ms |
  | `mode`, `phase` | state during the gap: `countdown`, `stage N`, `stage N, peek live`, `between`, `over`, `score screen`, `saved`, `title` |
  | `sinceRunMs` | real ms from the start of the run to the start of the gap |
  | `prevWorkMs` | how long the frame that opened the gap spent in `frame()` (our JS plus three.js draw calls) |
  | `workMs` | how long the frame after the gap took (the catch-up) |
  | `heapBeforeMB`, `heapAfterMB` | JS heap at the start of the frame before and after the gap (a drop means a GC ran inside it) |
  | `programsBefore`, `programsAfter` | compiled programs at the same two points (a rise means a compile happened in the gap) |
  | `evidence` | `loaf` entries (`ms`, `blockingMs`, `scriptMs`, `renderMs`, the top 3 `scripts` as invoker, file and character position), `longtask` entries (with Chromium's attribution `name`), and `timer` entries (a gap of more than 30 ms in a 10 ms main-thread heartbeat) that overlap the spike |

  The 10 ms heartbeat is a `setInterval` used on purpose. It keeps running when rAF stalls in the GPU
  process, and stops only when this page's main thread is busy or the whole process is not running.
- **`e2e/soak.py`:**
  - Injects a watcher into the board page that records its own rAF gaps over 50 ms, plus its LoAF and
    longtask entries, in epoch ms.
  - At the end it reads `__soak.spikes`, attaches the board stalls that overlap each spike (±20 ms)
    as `board`, and writes **`e2e/out/soak_spikes.json`**.
  - The file holds `summary` (count, runs with spikes, by mode, by phase, and how many spikes had a
    LoAF, a timer gap, a board stall or a change in program count), `spikes`, and the raw `board`
    list.
  - The CSV format and the pass/fail rules are unchanged.

In a production build, the script names in LoAF entries are minified. For readable names, run the
soak against `npm run dev`, or map the file and character position with `vite build --sourcemap`.

## Reading the next soak

Do this first: check that p95 and p99 match this soak (about 17.8 and 18.3 ms), so the observers and
heartbeat have not changed the workload. Then, for every spike in `soak_spikes.json`:

| Cause | Confirmed if | Ruled out if |
|---|---|---|
| **1. Host contention** | A `timer` gap about as long as the spike, so the heartbeat stalled too. No game `loaf` or `longtask`, or only a LoAF whose `scriptMs` and `renderMs` explain little of it. The board has a `frame` stall at the same `at`. No heap drop, no program change. Spikes cluster in wall-clock time whatever the `phase`. A rerun on a quiet machine (other programs closed, mains power, High performance plan) has no spike over 50 ms. Lining `at` up with `typeperf "\Processor(_Total)\% Processor Time" -si 1`, or with the Task Scheduler and Defender history, shows busy moments. | The heartbeat kept ticking through the spikes (no `timer` evidence), or a game LoAF's scripts account for the time. |
| **2. GPU process or board** | No `timer` gap (the game's main thread was free), no game `loaf`, a small `prevWorkMs`, and `board` is not empty: a board stall or long LoAF at the same moment, ideally with a `BroadcastChannel` message, `refresh` or replay frame among its scripts. Or a longtask `name` other than `self` (for example `same-origin` or `multiple-contexts`), which means the board shares the game's renderer thread. Decisive A/B test: the same soak without opening the board page loses the spikes. | `board` is empty for every spike, and the game page's own evidence explains them. |
| **3. GC pause** | `heapAfterMB` is clearly below `heapBeforeMB` (about 1 MB or more) across the spike, a game `loaf` or `longtask` covers the gap (the main thread was busy), and the LoAF's `scriptMs` doesn't account for its `ms`, or `prevWorkMs` is close to `ms`. | Heap is flat or rising across the spikes, or the main thread was idle (no LoAF, no `timer` gap). |
| **4. Run-boundary work** | Spikes with `phase: countdown` and `sinceRunMs` under about 1000, with LoAF scripts that are promise or IndexedDB callbacks (`resolve-promise`, `IDBRequest.onsuccess`). | Spikes are spread across stages and none sits at the start of a run. |
| **5. Shader compile** | `programsAfter > programsBefore` on a spike, or a LoAF script `FrameRequestCallback` with `prevWorkMs` close to `ms` on a first-of-its-kind event. Expected only for run 1. A long `FrameRequestCallback` with no program change points to driver work in the draw calls, which needs a Chrome trace. | After run 1, programs never change on a spike and `prevWorkMs` stays small. |
| **6. Timer catch-up** | A spike's `workMs` (the frame after the gap) is itself over 50 ms, or spikes come in chains (one spike's `start` equals the previous one's `end`). | `workMs` stays at normal frame cost after every gap. |

If the large spikes come back in one wall-clock window again and line up with cause 1's signature,
the game is not the problem: run booth soaks on a dedicated machine. If they line up with cause 2,
the next step is the A/B soak without the board. After that, a fix could limit the board's
`live` updates to real time, or stop the board's replay loop between clips.

## Result of the next soak (16 Dec 2026, run by hand after the review)

500 runs at speed 20 on a production build (localhost preview), same laptop and GPU, with the
instrumentation above. Host CPU was sampled every ~3 s alongside (1179 samples: median 11 %, p95 38 %).

- **No in-run spike this time.** Worst frame during play was 42.9 ms over all 500 runs (old soak:
  11 runs over 50 ms, up to 154 ms). p95 17.8 ms and p99 18.2 ms are the same as before, so the
  instrumentation did not change the workload. Same code, quieter host: this fits cause 1 (host
  contention) and fits none of causes 2-6. It is not proof, because the old soak has no host data.
- **A new, real stall that the old soak could not see:** 121 frames of 50-91 ms, every one in the
  score screen just after the save (`phase: saved`, about 6.4 s into the run). Each has a game LoAF and a
  heartbeat gap (the main thread was busy), and no board stall or program change. LoAF attribution:
  `IDBTransaction.oncomplete`, script 38-55 ms. That task runs the rest of `save()` after
  `await allEntries()`, and the cost was the card's QR code: `qrSvg` took 38 ms for an 80-character
  link and 102 ms for 200 characters. It ran more often late in the soak (13 stalls in runs 1-100,
  67 in runs 401-500).
- **Fix:** the QR mask penalty allocated an 11-element array for every position of every row and
  column of all eight masks. It now reads each row into one reused buffer. The output is byte-identical
  to the old encoder (checked for four link lengths), and it takes 2.9-6.4 ms instead of 38-102 ms.
- **Board heap check failed (5.6 -> 16.2 MB), but the measurement was at fault.** The board was
  sampled without a collection, unlike the game page, so the samples swung 5.4 <-> 16 MB and the last
  one happened to be high. Junie's board watcher holds 3 entries, so it is not the cause.
  `e2e/soak.py` now forces `gc()` on the board before each sample. A second soak checks it.

## Second soak, with the QR fix (16 Dec 2026, live build `95a502e`)

500 runs at speed 20 against https://headline-booth.vercel.app, same laptop, host CPU median 12 % (p95 39 %).

- **0 frames over 50 ms on any screen** (play, score screen, title): no spike in the log at all. Worst frame in
  play 45 ms; p95 17.8 ms, p99 18.3 ms. The score-screen stall is gone with the faster QR encoder.
- **Board heap after collection: 5.1-5.3 MB through all 500 runs** (first sample 4.5 MB on an empty board).
  The failure in the first soak was the measurement, not a leak.
- Game heap after collection 5.7-6.1 MB; GPU objects 92 geometries / 9 textures / 11 programs / 124 scene objects in
  every run (one more geometry and object than before: the trade's shot line, created once).
- Two soaks without a slow frame in play, on the same code that once showed 11, and no game-side cause found by the
  instrumentation. The old spikes are best explained by the laptop being busy (cause 1). Still not proven, so the
  README says what was measured, not more.
