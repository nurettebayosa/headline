import { describe, expect, it } from "vitest";
import { ANCHORS, BLOCKS, BODY_R, EYE, HEAD_Y, HEAD_R, feetAt, type Anchor, type Block } from "../src/game/site";

/*
 * Every angle must be fair: when the opponent is out, a click on the head can reach it; while
 * hidden, the cover really hides the head; and nobody floats in the air or stands inside a box.
 * A wrong `dir` once put a whole angle inside its own cover, where no click could ever land.
 */

type V = { x: number; y: number; z: number };
const cover = BLOCKS.filter((b) => b.blocks);

/** Slab test: does the segment from `a` to `b` pass through the box before reaching `b`? */
function blocked(a: V, b: V, box: Block): boolean {
  const min = { x: box.x - box.w / 2, y: box.y, z: box.z - box.d / 2 };
  const max = { x: box.x + box.w / 2, y: box.y + box.h, z: box.z + box.d / 2 };
  let t0 = 0;
  let t1 = 0.999; // stop just short of the target itself
  for (const k of ["x", "y", "z"] as const) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) {
      if (a[k] < min[k] || a[k] > max[k]) return false;
      continue;
    }
    let ta = (min[k] - a[k]) / d;
    let tb = (max[k] - a[k]) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}
const seen = (p: V) => !cover.some((box) => blocked(EYE, p, box));
const head = (a: Anchor, t: number): V => {
  const f = feetAt(a, t);
  return { x: f.x, y: f.y + HEAD_Y, z: f.z };
};
/** The centre and the top of the head: a hidden head must not show even its crown. */
const crown = (a: Anchor, t: number): V => ({ ...head(a, t), y: head(a, t).y + HEAD_R * 0.9 });

describe("site", () => {
  it.each(ANCHORS.map((a) => [a.label, a] as const))("%s: the head is in plain view when out", (_, a) => {
    expect(seen(head(a, 1))).toBe(true);
  });

  it.each(ANCHORS.map((a) => [a.label, a] as const))("%s: the head is behind cover while hidden", (_, a) => {
    expect(seen(head(a, 0))).toBe(false);
    expect(seen(crown(a, 0))).toBe(false);
  });

  it.each(ANCHORS.map((a) => [a.label, a] as const))("%s: stands on something and inside nothing when out", (_, a) => {
    const { x } = feetAt(a, 1);
    const under = a.y === 0 || BLOCKS.some((b) => Math.abs(b.y + b.h - a.y) < 0.01 && Math.abs(x - b.x) <= b.w / 2 && Math.abs(a.z - b.z) <= b.d / 2);
    expect(under).toBe(true);
    const inside = BLOCKS.filter(
      (b) =>
        b.y < a.y + HEAD_Y && b.y + b.h > a.y + 0.05 &&
        Math.abs(x - b.x) < b.w / 2 + BODY_R - 0.02 &&
        Math.abs(a.z - b.z) < b.d / 2 + BODY_R - 0.02,
    );
    expect(inside.map((b) => b.note)).toEqual([]);
  });

  it("is mirrored on the centre line: every angle and every box has a twin, so no side is heavier", () => {
    for (const a of ANCHORS) {
      const twin = ANCHORS.find((o) => o !== a && Math.abs(o.x + a.x) < 1e-9 && o.z === a.z && o.y === a.y && o.move === a.move);
      expect(twin, a.label).toBeDefined();
      if (a.move === "side") expect(twin!.dir).toBe(-a.dir);
    }
    for (const box of BLOCKS) {
      const twin = BLOCKS.find((o) => Math.abs(o.x + box.x) < 1e-9 && o.z === box.z && o.w === box.w && o.h === box.h && o.y === box.y);
      expect(twin, box.note).toBeDefined();
    }
  });
});
