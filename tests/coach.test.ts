import { describe, expect, it } from "vitest";
import { coachTip } from "../src/core/coach";
import type { Summary } from "../src/core/session";

const base: Summary = {
  score: 40_000, accuracy: 0.9, medianReactionMs: 300, preAimRate: 0.8, headRate: 0.9,
  hits: 60, peeks: 70, tradesWon: 15, trades: 18, fastestTradeMs: 250, bestStreak: 20,
};
const tip = (o: Partial<Summary>) => coachTip({ ...base, ...o });

describe("coach", () => {
  it("picks the habit a coach would fix first", () => {
    expect(tip({ hits: 0, accuracy: 0, preAimRate: 0 })).toMatch(/Rest your crosshair/);
    expect(tip({ accuracy: 0.3, preAimRate: 0.1 })).toMatch(/Fewer, surer clicks/);
    expect(tip({ preAimRate: 0.2 })).toMatch(/^Your hands are quick\. Park/);
    expect(tip({ preAimRate: 0.2, medianReactionMs: 520 })).toMatch(/^Park/);
    expect(tip({ tradesWon: 3 })).toMatch(/trade/);
    expect(tip({ headRate: 0.4 })).toMatch(/higher/);
    expect(tip({ hits: 30 })).toMatch(/footsteps/);
    expect(tip({})).toMatch(/^Clean run/);
  });

  it("never leaves the card empty and stays one short line", () => {
    for (const a of [0, 0.3, 0.6, 1]) for (const p of [0, 0.5, 1]) for (const h of [0, 0.5, 1]) {
      const t = tip({ accuracy: a, preAimRate: p, headRate: h, hits: a ? 30 : 0 });
      expect(t.length).toBeGreaterThan(20);
      expect(t.length).toBeLessThan(130);
    }
  });
});
