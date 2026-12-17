import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import mainSrc from "../src/main.ts?raw";
import indexHtml from "../index.html?raw";
import boardHtml from "../board.html?raw";
import cardHtml from "../card.html?raw";
import coachSrc from "../src/core/coach.ts?raw";
import storySrc from "../src/card/story.ts?raw";
import replaySrc from "../src/board/replay.ts?raw";

// Playtest notes and agent mistakes, turned into checks that fail the build instead of lines in a prompt.
const main = mainSrc.replace(/\r\n/g, "\n");
// CSS is read from disk: in Vitest a "?raw" import of a .css file comes back empty (18 Dec: the CSS
// guards had been passing on an empty string).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("../src/style.css");
const boardCssSrc = read("../src/board/board.css");
const cardCssSrc = read("../src/card/card.css");

/** The body of a top-level function in main.ts, from its signature to the closing brace at column 0. */
function body(name: string): string {
  const start = main.indexOf(`function ${name}(`);
  expect(start, `function ${name} exists`).toBeGreaterThan(-1);
  const end = main.indexOf("\n}\n", start);
  return main.slice(start, end);
}

describe("guards", () => {
  it("the CSS the guards read is the real file, not an empty string", () => {
    for (const src of [css, boardCssSrc, cardCssSrc]) expect(src.length).toBeGreaterThan(1000);
  });

  it("shot feel never moves the 3D view (15 Dec: a view that moved under the cursor made shots land beside the crosshair)", () => {
    for (const fn of ["shotFeel", "tradeFeel"]) {
      expect(body(fn), fn).not.toMatch(/\bworld\.|camera|\.rotation|\.position|setView|look/);
    }
  });

  it("overlay animations touch only opacity, scale and transform, so they never cause layout", () => {
    const calls = [...main.matchAll(/\.animate\(([\s\S]*?)\{\s*duration/g)].map((m) => m[1]);
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      const keys = [...c.matchAll(/([a-zA-Z]+)\s*:/g)].map((m) => m[1]);
      for (const k of keys) expect(["opacity", "scale", "transform", "offset"], `animated key ${k}`).toContain(k);
    }
  });

  it("CSS never uses transition: all and no keyframe moves width, height, top or left", () => {
    expect(css).not.toMatch(/transition:\s*all/);
    for (const m of css.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?)\}\s*\}/g)) {
      expect(m[2], `@keyframes ${m[1]}`).not.toMatch(/(^|[\s{;])(width|height|top|left)\s*:/);
    }
  });

  it("every overlay animation has a reduced-motion path", () => {
    for (const fn of ["shotFeel", "tradeFeel"]) expect(body(fn), fn).toMatch(/calm\.matches/);
  });

  it("text a player reads uses typographic apostrophes and quotes (house rule: cek_petik), never straight ones", () => {
    const visible = (html: string) =>
      html
        .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "")
        .replace(/<[^>]*?(?:aria-label|alt|title|content)="([^"]*)"[^>]*>/g, " $1 ")
        .replace(/<[^>]+>/g, " ");
    for (const [name, html] of [["index", indexHtml], ["board", boardHtml], ["card", cardHtml]] as const) {
      expect(visible(html), name).not.toMatch(/[A-Za-z]'[A-Za-z]|"[A-Za-z]/);
    }
    for (const line of coachSrc.match(/return "[^"]*"/g) ?? []) expect(line).not.toMatch(/[A-Za-z]'[A-Za-z]/);
  });

  it("a trade always says so on screen and on the screen edge (16 Dec playtest: 'trade is unclear')", () => {
    const i = main.indexOf('banner("Trade!"');
    expect(i).toBeGreaterThan(-1);
    expect(main.slice(i, i + 200)).toMatch(/tradeFeel\(\)/);
  });

  it("no CSS asks for a font weight that is not loaded (only Barlow 600/800 and Mono 500 ship), and nothing is italic (v3 broadcast look)", () => {
    for (const [name, src] of [["style.css", css], ["board.css", boardCssSrc], ["card.css", cardCssSrc]] as const) {
      expect(src, name).not.toMatch(/font(-weight)?:\s*(700|900|bold)\b/);
      expect(src, name).not.toMatch(/\bitalic\b/);
    }
    expect(storySrc).not.toMatch(/\bitalic\b/);
  });

  it("the board's live panel is styled by its id, never by .live, which is the red dot in the LIVE bug (18 Dec: the bug turned into a huge red box)", () => {
    expect(boardCssSrc).not.toMatch(/(^|[\s,}])\.live(?![-\w])/m);
  });

  it("the replay covers its frame instead of letterboxing (18 Dec: black bars above and below the instant replay)", () => {
    expect(replaySrc).toMatch(/Math\.max\(r\.width, r\.height \* aspect\)/);
  });

  it("every page passes axe's landmark and heading checks: the 3D view sits in a region, each page has one h1 (18 Dec axe audit)", () => {
    expect(indexHtml).toMatch(/<div role="region" aria-label="[^"]+">\s*<canvas id="view"/);
    for (const [name, html] of [["index", indexHtml], ["board", boardHtml]] as const) expect(html.match(/<h1\b/g)?.length, name).toBe(1);
  });

  it("the score to beat appears on the title, the result card and the board", () => {
    for (const id of ["tobeat-name", "tobeat-score", "end-beat", "end-tier"]) expect(indexHtml, id).toContain(`id="${id}"`);
    for (const id of ["tobeat-row", "tobeat-form", "tobeat-clear", "tobeat-msg"]) expect(boardHtml, id).toContain(`id="${id}"`);
    expect(cardHtml).toContain('id="c-tier"');
  });
});
