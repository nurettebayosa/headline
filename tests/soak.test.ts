import { describe, expect, it } from "vitest";
import { Session, RUN_MS, summarize, type Peek } from "../src/core/session";
import { cleanName, top, type Entry } from "../src/core/board";
import { mulberry32 } from "../src/core/rng";
import { ANCHORS } from "../src/game/site";

/*
 * A booth day, sped up: 500 players back to back, each a different seed and a different kind of
 * player, from someone who never clicks to someone who never misses. Every run must end on time,
 * every number on the score screen must be a real number in range, and the board must stay sorted.
 */

type Style = "idle" | "spammer" | "casual" | "good" | "perfect";
const STYLES: Style[] = ["idle", "spammer", "casual", "good", "perfect"];

function playOne(seed: number, style: Style) {
  const rnd = mulberry32(seed ^ 0x9e3779b9);
  const s = new Session({ seed, anchors: ANCHORS.length, now: 0 });
  const pending: { at: number; peek: Peek | null; zone: "head" | "body" }[] = [];
  let endedAt = -1;
  for (let now = 0; now <= RUN_MS + 5000; now += 16) {
    for (const ev of s.update(now)) {
      if (ev.type !== "reveal") continue;
      const p = ev.peek;
      if (style === "perfect") pending.push({ at: p.revealAt + 150, peek: p, zone: "head" });
      else if (style === "good" && rnd() < 0.85) pending.push({ at: p.revealAt + 220 + rnd() * 200, peek: p, zone: rnd() < 0.7 ? "head" : "body" });
      else if (style === "casual" && rnd() < 0.55) pending.push({ at: p.revealAt + 350 + rnd() * 700, peek: p, zone: rnd() < 0.4 ? "head" : "body" });
    }
    if (style === "spammer" && rnd() < 0.08) pending.push({ at: now, peek: rnd() < 0.3 ? s.current : null, zone: "body" });
    for (let i = pending.length - 1; i >= 0; i--) {
      const q = pending[i];
      if (q.at > now) continue;
      pending.splice(i, 1);
      s.shoot(now, q.peek ? { peekId: q.peek.id, zone: q.zone } : null, style === "perfect");
    }
    if (s.over) {
      endedAt = now;
      break;
    }
  }
  return { s, endedAt };
}

describe("soak: 500 players in a row", () => {
  it("every run ends on time with sane numbers, and the board stays ordered", () => {
    const board: Entry[] = [];
    const byStyle = new Map<Style, number[]>();
    for (let i = 0; i < 500; i++) {
      const seed = (i * 2654435761) >>> 0;
      const style = STYLES[i % STYLES.length];
      const { s, endedAt } = playOne(seed, style);
      expect(endedAt, `seed ${seed} never ended`).toBeGreaterThan(0);
      expect(Math.abs(endedAt - RUN_MS)).toBeLessThan(500);

      const sum = summarize(s.stats);
      for (const [k, v] of Object.entries(sum)) {
        if (typeof v === "number") expect(Number.isFinite(v), `${k} is ${v} for seed ${seed}`).toBe(true);
      }
      expect(sum.score).toBeGreaterThanOrEqual(0);
      expect(sum.accuracy).toBeGreaterThanOrEqual(0);
      expect(sum.accuracy).toBeLessThanOrEqual(1);
      expect(sum.preAimRate).toBeLessThanOrEqual(1);
      expect(sum.hits).toBeLessThanOrEqual(s.stats.peeks);
      expect(sum.tradesWon).toBeLessThanOrEqual(sum.trades);
      expect(sum.bestStreak).toBeLessThanOrEqual(s.stats.peeks);
      if (style === "idle") expect(sum.score).toBe(0);
      if (style === "perfect") expect(s.stats.escaped).toBe(0);

      byStyle.set(style, [...(byStyle.get(style) ?? []), sum.score]);
      board.push({
        id: String(i),
        name: cleanName(["ACE", "BOB", "CAT", "DAN", "EVE"][i % 5]),
        score: sum.score,
        medianReactionMs: sum.medianReactionMs,
        preAimRate: sum.preAimRate,
        accuracy: sum.accuracy,
        day: "2027-01-12",
        at: 1_765_000_000_000 + i * 120_000,
      });
    }

    const ranked = top(board, 500);
    for (let i = 1; i < ranked.length; i++) expect(ranked[i - 1].score).toBeGreaterThanOrEqual(ranked[i].score);

    // Skill must show in the score: each better kind of player beats the one before, on average.
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const order: Style[] = ["idle", "casual", "good", "perfect"];
    for (let i = 1; i < order.length; i++) expect(mean(byStyle.get(order[i])!)).toBeGreaterThan(mean(byStyle.get(order[i - 1])!));
  });
});
