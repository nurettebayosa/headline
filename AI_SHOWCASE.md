# How Headline was built: one developer, coding agents, and JetBrains tools

Headline is a 90-second booth game for a Cloud9 event. This file tells how it was built, honestly: who
decided what, which agent wrote what, what the JetBrains tools did, and where each claim can be checked
in this repository.

## Who did what

| | Role | Evidence |
|---|---|---|
| **Developer** | Chose the idea and the category. Played the builds, said what felt wrong, and made every product call. Signed in to JetBrains and accepted the licence terms. | The decisions below. The playtest that changed the Trade stage. |
| **Claude Code** (main coding agent) | Wrote the game, the tests and the docs. It had to back every claim with a test or a measurement it showed. | Over 30 commits on 15–16 Dec 2026. 61 unit tests in 8 files. 3 browser scripts on a real GPU. |
| **WebStorm 2026.3** | Second reviewer through its inspections. It also holds the shared run setup. | `.idea/runConfigurations/`, `.idea/inspectionProfiles/`, [`docs/inspections.md`](docs/inspections.md) |
| **Junie, run through JetBrains Air** | An independent reviewer and investigator. It had a different model context, a clean checkout, no secrets, and a narrow brief. | [`docs/junie-review.md`](docs/junie-review.md), [`docs/soak-spikes.md`](docs/soak-spikes.md), `src/core/spikes.ts`, [`.junie/guidelines.md`](.junie/guidelines.md) |

The organisers [confirmed in the hackathon forum](https://cloud9.devpost.com/forum_topics/46059-can-an-entry-be-built-mostly-by-an-ai-coding-agent-if-i-choose-the-idea-direct-it-and-review-every-build)
that this way of working is eligible: the entrant chooses the idea, directs the agent, and reviews every build.

## The JetBrains part, step by step

### 1. WebStorm: inspections as a second reviewer

- The agent ran WebStorm's full inspection pass headless (`inspect.bat`) on the whole project. It triaged
  all 72 findings by hand: it fixed the real ones and wrote down why each of the others stays. The
  re-run showed 53. The record is in [`docs/inspections.md`](docs/inspections.md).
- Two of the 72 mattered. The offline service worker did not wait for its cache writes. It also had no
  types at all. It now waits, and it is type-checked against the WebWorker library in every build
  (`tsconfig.sw.json`, run by `npm run check`).
- One trap is worth passing on. The second headless pass read stale cached files and reported fixes as
  still broken. Clearing `%LOCALAPPDATA%\JetBrains\WebStorm2026.3\caches` before each run fixed it.
- The repository ships the run configurations: dev server, build, unit tests, e2e local, e2e live, and
  the 500-run soak. It also ships the inspection profile. A clone opens in WebStorm ready to run.

### 2. Junie through Air: a code review the main agent could not do on itself

An agent reviewing its own commits tends to find what it expects. So the review went to a different
agent with a narrow brief.

- **Setup.** We used the Air CLI 3.2.0 on the hackathon's AI Ultimate licence, with `air agents add junie`.
  Junie 26.12.2 ran in a fresh git worktree. That worktree had no `.env` file, so no deploy token was
  in reach. Junie was told to review the last ten commits for correctness and to write one file only.
  The command shape was:
  `air agents run junie -- --task "<brief>" --trust-project --output-format=json`.
- **Cost and time.** About one minute, 21 + 48 model calls, about US$1.28 of credit (session
  `session-261216-090826-1wx6`).
- **Result.** Six findings. Its text is kept unedited in [`docs/junie-review.md`](docs/junie-review.md),
  and a table at the end gives our verdict on each one.

| Junie said | We found | What changed |
|---|---|---|
| Fonts referenced only from CSS are never cached for offline use | **Real.** Our own offline test missed it because it used the same blind spot as the worker. | The worker now also scans the bundled CSS. The test now fails on the old worker (13 font files missing) and passes on the new one. |
| The playtest export counts every walk-away `FAN` as one returning player | **Real.** | Shared names get no run number. A unit test pins this. |
| A late `waitUntil` loses the cache refresh on a slow network | Correct per the spec, but it **did not reproduce** in Chrome. | We kept the spec-safe version and wrote down that Chrome tolerates the old one. |
| Three more (failed install, icon caching, tempo change mid-event) | Plausible or operational. | Noted, not changed, with the reason given. |

Checking finding #4 by hand turned up a seventh bug that neither agent had reported. In the board's staff
panel, a queued `toggle` event could wipe the event name a staff member had just typed. One live
browser test in three failed on it. It is fixed (`c5f997a`), and the live test passed 3 of 3 afterwards.

### 3. Junie through Air again: the slow frames nobody could explain

Our first 500-run soak logged 11 runs with one frame over 50 ms, and we did not know why. We sent this to
Junie through Air as a second task, in the same kind of clean worktree (session `session-261216-102234-ma6p`,
about US$2.16 of credit).

- Junie ranked six possible causes, each with the evidence for and against it.
- It wrote the smallest instrumentation that can tell them apart. It is soak-only and behind
  `if (SOAK)`: every slow frame on any screen is logged with its phase, its long-animation-frame
  attribution and a main-thread heartbeat (`src/core/spikes.ts`, `tests/spikes.test.ts`).
- It noticed that one of our soak logs came from an older build than we thought.

We reviewed the patch (type check, 61 tests, build) and ran the next soak with it. During play there was
no slow frame at all. The soak did show something the old one could not: a 50–91 ms stall on the score
screen after about one save in four (121 of 500 runs). The attribution pointed at the QR code for the take-home card. The encoder
allocated a fresh array for every module of every mask. It now reuses one buffer. It produces
byte-identical codes (checked at four link lengths) 13–16× faster: 38–102 ms became 3–6 ms.

The soak after the fix ran against the live build: 500 of 500 runs, and no frame over 50 ms on any
screen. The whole story, with the numbers from both soaks, is in [`docs/soak-spikes.md`](docs/soak-spikes.md).

## Eight moments where the loop mattered

Each of these began as a claim that turned out to be wrong.

1. **"Every angle can be hit."** A geometry test treats the site as data: every head is visible when
   out and hidden when in. It found an angle where no click could ever land. This was fixed before
   anyone played.
2. **"The live site passes."** The e2e script read its URL from an environment variable and ignored its
   argument. Every "live" run had tested localhost. Now the script takes the URL as its argument and
   prints `testing <URL>` first.
3. **"It works offline after one visit."** The developer opened the live link and saw bare HTML. The
   agent reproduced the bug in a persistent browser profile: a cached page pointed at files a deploy had
   removed. There is now a new worker, and a test that fails against the old one.
4. **"The soak failed: the heap grew."** The floor of the heap was flat. The check compared samples
   taken whenever V8 happened to collect garbage. We kept the threshold and fixed the measurement
   (collect, then sample), rather than loosening the rule. The board went from "5.6 → 16.2 MB, fail"
   to a flat 5.1–5.3 MB.
5. **"Isn't it too fast for people?"** The developer asked. The agent answered with one published
   number and one estimate. The published number: a click reaction has a median near 273 ms (Human
   Benchmark). The estimate: turning a first-person view onto a head 10–18 px across takes a newcomer
   roughly a second. Stage 1 slowed from 1000 to 1400 ms per peek. The reasoning sits next to the
   numbers in `src/core/session.ts`.
6. **"What is Trade even for? My teammate just fell over."** That was the developer's first real
   playtest. Every test passed, and the bot traded perfectly, but a person could not see why the
   teammate dropped. The fix was a red shot line from the shooter's head to the teammate, drawn over
   cover. The banner now says what to do: "Teammate down. Hit the shooter." Only a human could have
   found this one.
7. **"The fix is in, so it stays fixed."** After launch week we added shot feel: a hit marker, a
   crosshair kick, a red flash at the screen edge on a trade. That touches exactly the code where two
   earlier bugs lived (shots landing beside the crosshair; the unreadable trade). A note in a prompt
   would not stop the next agent from undoing either fix, so each became a check in
   `tests/guards.test.ts`. The shot feel may not move the 3D view; overlay animations may touch only
   opacity and transform, each with a reduced-motion path; a trade must flash. We broke a guard on
   purpose to confirm it turns red. The e2e run now also checks that every hit drew a marker, that the
   marker sits on the crosshair, and that trades flushed the edge, on the live site.
8. **"The CSS guards pass."** During the v3 redesign (18 Dec) the agent added a guard against italic
   type and checked it by eye against a file that still had one italic rule. The guard stayed green.
   Under Vitest a `?raw` import of a `.css` file comes back as an empty string, so every CSS guard,
   including the older "no `transition: all`" one, had been checking nothing since it was written. The
   guards now read the CSS from disk, a new test fails if any file they read is shorter than 1,000
   characters, and the first real run caught the leftover italic. A check that cannot fail is worse
   than none, because it reads as proof.

## What we would tell another team

- Give a second agent a narrow brief and a clean checkout, and keep its text unedited. Then verify
  every finding yourself. Junie's review was most useful where it disagreed with the tests we already had.
- Ask the reviewer for the instrumentation that tells the hypotheses apart, not for a fix. The QR stall
  was found because the next measurement was designed before the next guess.
- Keep secrets out of the agent's reach by construction: a worktree with no `.env`, and a brief that
  allows writing one file.
- Keep the human on taste and on the real device. Two of the bugs above, the bare offline page and the
  unreadable trade, were found by a person looking.
- Fix the measurement only when you can show the measurement was wrong. Otherwise fix the code.
- Turn every correction into a check that fails the build, not another line in the prompt. Prompts are
  read once; a red test is read every time.

## Limits, stated plainly

- So far only the developer has played it. The pacing rests on published reaction-time numbers and
  that one playtest. The staff CSV export is built as a playtest sheet for the first event.
- Junie finding #1 did not reproduce in Chrome. We say so instead of counting it as a catch.
- No match data or player data from GRID is used or committed. Everything in the game is original or
  under an open licence (MIT code, OFL fonts, synthesised sound).
