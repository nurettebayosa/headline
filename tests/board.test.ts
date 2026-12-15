import { describe, expect, it } from "vitest";
import { cleanName, compare, dayKey, rankOf, top, toCsv, type Entry } from "../src/core/board";

const e = (id: string, score: number, extra: Partial<Entry> = {}): Entry => ({
  id,
  name: "AAA",
  score,
  day: "2027-01-12",
  at: 1,
  medianReactionMs: 300,
  preAimRate: 0.5,
  accuracy: 0.8,
  ...extra,
});

describe("board", () => {
  it("uses the local day, not UTC", () => {
    const t = Date.UTC(2027, 0, 13, 2, 0); // 02:00 UTC on 13 Jan = 18:00 on 12 Jan in Los Angeles (UTC-8)
    expect(dayKey(t, 480)).toBe("2027-01-12");
    expect(dayKey(t, -420)).toBe("2027-01-13"); // Jakarta, UTC+7
  });

  it("ranks by score, then faster reaction, then earlier", () => {
    const list = [e("a", 100), e("b", 200), e("c", 100, { medianReactionMs: 250 }), e("d", 100, { at: 0 })];
    expect(top(list, 10).map((x) => x.id)).toEqual(["b", "c", "d", "a"]);
    expect(compare(e("x", 5), e("y", 5, { medianReactionMs: null }))).toBeLessThan(0);
  });

  it("filters by day and gives a rank", () => {
    const list = [e("a", 100), e("b", 300), e("c", 900, { day: "2027-01-11" })];
    expect(top(list, 10, "2027-01-12").map((x) => x.id)).toEqual(["b", "a"]);
    expect(rankOf(list, e("new", 200))).toBe(2);
    expect(rankOf(list, e("new", 1000))).toBe(1);
  });

  it("cleans names to three letters and blocks slurs, including digit swaps", () => {
    expect(cleanName("ab")).toBe("AB_");
    expect(cleanName("c9 fan")).toBe("C9F");
    expect(cleanName("n1g")).toBe("???");
    expect(cleanName("A55")).toBe("???");
    expect(cleanName("JOE")).toBe("JOE");
  });

  it("exports a CSV per day with ranks", () => {
    const csv = toCsv([e("a", 100), e("b", 300, { name: "ZED" }), e("c", 50, { day: "2027-01-11" })]);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("day,rank,name,score");
    expect(lines[1].startsWith("2027-01-11,1,")).toBe(true);
    expect(lines[2].startsWith("2027-01-12,1,ZED,300")).toBe(true);
  });
});
