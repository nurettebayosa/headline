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

  it("exports per-stage hits and which run of the day it was for that name", () => {
    const a = e("a", 100, { name: "SAM", at: 1000, stageHits: [3, 2, 1], stagePeeks: [9, 12, 16] });
    const b = e("b", 400, { name: "SAM", at: 2000, stageHits: [7, 6, 4], stagePeeks: [9, 12, 16] });
    const old = e("c", 50, { name: "OLD", at: 500 });
    const lines = toCsv([a, b, old]).trim().split("\n");
    expect(lines[0].endsWith("s1_hits,s1_peeks,s2_hits,s2_peeks,s3_hits,s3_peeks,run_of_name")).toBe(true);
    const cols = (l: string) => l.split(",");
    expect(cols(lines[1]).slice(2, 4)).toEqual(["SAM", "400"]);
    expect(cols(lines[1]).slice(8)).toEqual(["7", "9", "6", "12", "4", "16", "2"]);
    expect(cols(lines[2]).slice(8)).toEqual(["3", "9", "2", "12", "1", "16", "1"]);
    // Entries saved before the per-stage counts existed leave those cells empty.
    expect(cols(lines[3]).slice(8)).toEqual(["", "", "", "", "", "", "1"]);
  });

  it("gives no run number to names many people share (FAN, ???, nothing typed)", () => {
    const rows = [
      e("a", 10, { name: "FAN", at: 1 }),
      e("b", 20, { name: "FAN", at: 2 }),
      e("c", 30, { name: "???", at: 3 }),
      e("d", 40, { name: "___", at: 4 }),
      e("f", 50, { name: "AB_", at: 5 }),
    ];
    const last = (l: string) => l.split(",").at(-1);
    const byName = Object.fromEntries(toCsv(rows).trim().split("\n").slice(1).map((l) => [l.split(",")[2] + l.split(",")[3], last(l)]));
    expect(byName).toEqual({ FAN10: "", FAN20: "", "???30": "", ___40: "", AB_50: "1" });
  });
});
