import { describe, expect, it } from "vitest";
import mainSrc from "../src/main.ts?raw";
import cssSrc from "../src/style.css?raw";
import indexHtml from "../index.html?raw";
import boardHtml from "../board.html?raw";
import cardHtml from "../card.html?raw";
import coachSrc from "../src/core/coach.ts?raw";

// Playtest notes and agent mistakes, turned into checks that fail the build instead of lines in a prompt.
const main = mainSrc.replace(/\r\n/g, "\n");
const css = cssSrc.replace(/\r\n/g, "\n");

/** The body of a top-level function in main.ts, from its signature to the closing brace at column 0. */
function body(name: string): string {
  const start = main.indexOf(`function ${name}(`);
  expect(start, `function ${name} exists`).toBeGreaterThan(-1);
  const end = main.indexOf("\n}\n", start);
  return main.slice(start, end);
}

describe("guards", () => {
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
});
