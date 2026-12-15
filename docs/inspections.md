# WebStorm inspection pass (15 Dec 2026)

WebStorm 2026.3.1, the project's shared profile (`.idea/inspectionProfiles/Project_Default.xml`, the default
inspections), run headless over the whole repository with `inspect.bat`. Each finding was checked by hand
before anything changed; the IDE caches were cleared before each run after we found a run reading stale files.

**72 findings before, 53 after.** Every finding still open is listed below with the reason it stays.

## Fixed

| Inspection | Where | What it found | Change |
|---|---|---|---|
| Missing await (1) | `public/sw.js` | `cache.put` not awaited: the browser may stop the worker before a cached copy is written | `ev.waitUntil(cache.put(...))` in both cache paths |
| Unresolved reference (8) | `public/sw.js` | `waitUntil`, `clients`, `respondWith` unknown: the worker had no types at all | Types in JSDoc, and a real type check: `tsconfig.sw.json` (lib WebWorker, strict) runs in `npm run check` and `npm run build`. It found one more untyped parameter, now typed. The IDE's JavaScript engine has no service worker library, so those three inspections are suppressed in this one file, with the reason at the top |
| Field can be readonly (3) | `src/core/session.ts`, `src/main.ts` | `rng` and `anchors` never reassigned | `readonly` |
| Duplicate ignore entry (1) | `.gitignore` | `.env*` listed twice | One entry |
| Grammar (6) | README, `coach.ts`, `world.ts`, `sw.js` | "score card", "back light", "a deploy" as a noun | "scorecard", "backlight", "deployment" |

The service worker change was verified with `e2e/offline_e2e.py` on a production build (6 of 6), and the same
test still fails against the first version of the worker.

## Kept, with the reason

| Inspection | Count | Why it stays |
|---|---|---|
| Unused CSS selector | 17 | The classes are set from script (`touch`, `key`, `pop`, `miss`, `empty`) or used in markup the inspection does not link to (`.broken` on the card page) |
| Overwritten property | 4 | `height: 100vh; height: 100dvh;` on purpose: the first is the fallback for browsers without dynamic viewport units |
| No generic font name | 1 | The family is `var(--display)`, which ends in `sans-serif`; the inspection cannot see into the variable |
| Duplicated jQuery selector | 5 | There is no jQuery: `$` is a one-line `getElementById` |
| Unused global symbol | 1 | `interface Window` is a declaration merge for the test hooks |
| Pointless arithmetic | 1 | `POINTS.body * 1` in a test spells out the x1 multiplier |
| American spelling | 19 | The project is written in British English throughout (colour, centre, -ise) |
| Grammar | 5 | Four are in a local file that is not in the repository; one ("a head higher") reads as intended |
