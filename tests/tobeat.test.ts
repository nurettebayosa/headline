import { describe, expect, it } from "vitest";
import { beatLine, cleanToBeat, tierOf, TIERS } from "../src/core/tobeat";

describe("score to beat", () => {
  it("keeps a clean name and score, upper case, capped", () => {
    expect(cleanToBeat({ name: " v1c ", score: 52400 })).toEqual({ name: "V1C", score: 52400 });
    expect(cleanToBeat({ name: "the   house", score: "41,250" })).toEqual({ name: "THE HOUSE", score: 41250 });
    expect(cleanToBeat({ name: "a very long name indeed", score: 10 })?.name).toBe("A VERY LONG");
  });

  it("drops markup and anything it cannot show honestly", () => {
    expect(cleanToBeat({ name: "<img src=x>", score: 100 })?.name).toBe("IMG SRCX");
    for (const bad of [null, undefined, {}, { name: "A", score: 5 }, { name: "OK", score: 0 }, { name: "OK", score: -3 }, { name: "OK", score: "lots" }, { name: "OK", score: 1e9 }, { name: "OK", score: Number.NaN }]) {
      expect(cleanToBeat(bad as never)).toBeNull();
    }
  });

  it("says beat, level or short, with the gap", () => {
    const t = { name: "V1C", score: 52400 };
    expect(beatLine(60000, t)).toEqual({ beat: true, text: "You beat V1C by 7,600." });
    expect(beatLine(52400, t)?.beat).toBe(false);
    expect(beatLine(40000, t)).toEqual({ beat: false, text: "12,400 short of V1C." });
    expect(beatLine(1, null)).toBeNull();
  });
});

describe("tiers", () => {
  it("are ordered and cover every score from zero", () => {
    expect(TIERS[0].min).toBe(0);
    for (let i = 1; i < TIERS.length; i++) expect(TIERS[i].min).toBeGreaterThan(TIERS[i - 1].min);
  });

  it("place a score in the right band and name the next one", () => {
    expect(tierOf(0)).toMatchObject({ name: "Rookie", next: { name: "Contender" } });
    expect(tierOf(TIERS[1].min).name).toBe("Contender");
    expect(tierOf(TIERS[1].min - 1).name).toBe("Rookie");
    expect(tierOf(10_000_000)).toMatchObject({ name: "Headliner", next: null });
  });
});
