# Project guidelines for Junie

Headline is a browser mini game for an esports event booth: three.js r186, TypeScript, Vite, no framework.

## Commands

- `npm run check`: type-check the game and the service worker (`tsconfig.sw.json`).
- `npm test`: unit tests (vitest). They must all pass after every change.
- `npm run build`: type checks, then the production bundle in `dist/`.
- `python e2e/play_e2e.py <url>` and `python e2e/offline_e2e.py <url>`: browser tests on the GPU (Playwright).

## Rules

- Logic that can be pure lives in `src/core/` and has a test in `tests/`. Rendering stays in `src/game/`.
- A run must not allocate GPU objects: reuse geometries, materials and textures.
- British English in code, comments and docs (colour, centre, -ise).
- No third-party assets: sounds are synthesised, figures are built from geometry.
- Never add match data, player data or any file from the GRID data portal to the repository.
- Comments say why, not what. Keep changes small and explain each one in the commit message.
