import { describe, expect, it } from "vitest";
import { aimAt, caption, isClip, makeClip, pickBest, rateAt, LEAD_MS, TAIL_MS, type HitRecord } from "../src/core/highlight";
import type { Peek } from "../src/core/session";

const peek = (o: Partial<Peek> = {}): Peek => ({ id: 1, stage: 1, kind: "peek", anchor: 3, cueAt: 10_000, revealAt: 10_450, hideAt: 11_450, ...o });
const hit = (o: Partial<HitRecord> = {}): HitRecord => ({ peek: peek(), at: 10_650, zone: "head", preAimed: false, reactionMs: 200, ...o });

describe("highlight", () => {
  it("prefers a trade, then pre-aimed, then a headshot, then speed", () => {
    const fast = hit({ reactionMs: 150 });
    const pre = hit({ preAimed: true, reactionMs: 330 });
    const trade = hit({ peek: peek({ kind: "trade" }), reactionMs: 420, zone: "body" });
    expect(pickBest([fast, pre])).toBe(pre);
    expect(pickBest([fast, pre, trade])).toBe(trade);
    expect(pickBest([hit({ zone: "body", reactionMs: 150 }), hit({ reactionMs: 250 })])!.zone).toBe("head");
    expect(pickBest([])).toBeNull();
  });

  it("cuts the clip around the moment, in clip time and screen fractions", () => {
    const samples: number[] = [];
    for (let t = 8_000; t <= 13_000; t += 16) samples.push(t, 800, 450);
    const c = makeClip(hit(), samples, samples.length / 3, { w: 1600, h: 900 }, "ACE");
    expect(c.cue).toBe(LEAD_MS);
    expect(c.reveal - c.cue).toBe(450);
    expect(c.hit - c.reveal).toBe(200);
    expect(c.end).toBe(c.hit + TAIL_MS);
    expect(c.aspect).toBeCloseTo(1.778, 3);
    expect(c.path[0][0]).toBeGreaterThanOrEqual(0);
    expect(c.path[c.path.length - 1][0]).toBeLessThanOrEqual(c.end);
    expect(c.path.every(([, x, y]) => x === 0.5 && y === 0.5)).toBe(true);
    expect(JSON.stringify(c).length).toBeLessThan(4000);
    expect(isClip(JSON.parse(JSON.stringify(c)))).toBe(true);
  });

  it("starts early enough to see the steps even when the cue is short", () => {
    const c = makeClip(hit({ peek: peek({ cueAt: 10_300 }) }), [], 0, { w: 1600, h: 900 }, "ACE");
    expect(c.reveal).toBe(400 + LEAD_MS);
  });

  it("plays slow from just before the reveal to just after the shot", () => {
    const c = makeClip(hit(), [], 0, { w: 1600, h: 900 }, "ACE");
    expect(rateAt(c, c.cue)).toBe(1);
    expect(rateAt(c, c.reveal)).toBeLessThan(0.5);
    expect(rateAt(c, c.hit)).toBeLessThan(0.5);
    expect(rateAt(c, c.end)).toBe(1);
  });

  it("interpolates the crosshair and holds the ends", () => {
    const c = { ...makeClip(hit(), [], 0, { w: 100, h: 100 }, "ACE"), path: [[100, 0, 0], [200, 1, 0.5]] as [number, number, number][] };
    expect(aimAt(c, 0)).toEqual({ x: 0, y: 0 });
    expect(aimAt(c, 150)).toEqual({ x: 0.5, y: 0.25 });
    expect(aimAt(c, 999)).toEqual({ x: 1, y: 0.5 });
  });

  it("is driven by time, not timers: scrubbing out of order gives the same frame every time", () => {
    // From the motion-design rule "jump to t = 3.2 s, back to 0.4 s; both frames must match every time".
    const path: [number, number, number][] = [];
    for (let i = 0; i <= 60; i++) path.push([i * 40, 0.3 + 0.4 * Math.sin(i / 7), 0.5 + 0.2 * Math.cos(i / 5)]);
    const c = { ...makeClip(hit(), [], 0, { w: 1600, h: 900 }, "ACE"), path };
    const at = (t: number) => ({ ...aimAt(c, t), rate: rateAt(c, t) });
    const ts = [2000, 400, 1320, 17, 2400, 400, 2000, 999];
    const first = ts.map(at);
    const again = [...ts].reverse().map(at).reverse();
    expect(again).toEqual(first);
  });

  it("says what made the moment", () => {
    const c = makeClip(hit({ preAimed: true, peek: peek({ kind: "trade" }) }), [], 0, { w: 16, h: 9 }, "ACE");
    expect(caption(c)).toBe("200 ms · pre-aimed · headshot · trade");
  });

  it("rejects anything that is not a clip", () => {
    const good = makeClip(hit(), [], 0, { w: 1600, h: 900 }, "ACE");
    for (const bad of [null, 3, "x", {}, { ...good, v: 2 }, { ...good, anchor: -1 }, { ...good, end: Infinity }, { ...good, aspect: 0 }, { ...good, path: "no" }, { ...good, hit: good.end + 1 }]) {
      expect(isClip(bad)).toBe(false);
    }
  });
});

describe("the board's demo moment", () => {
  it("is a valid clip on a real angle, a head hit", async () => {
    const { DEMO_CLIP } = await import("../src/board/demo-clip");
    const { ANCHORS } = await import("../src/game/site");
    expect(isClip(DEMO_CLIP)).toBe(true);
    expect(DEMO_CLIP.anchor).toBeLessThan(ANCHORS.length);
    expect(DEMO_CLIP.zone).toBe("head");
  });
});
