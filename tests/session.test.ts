import { describe, expect, it } from "vitest";
import { Session, STAGES, COUNTDOWN_MS, BETWEEN_MS, RUN_MS, multiplierFor, summarize, POINTS, type Peek } from "../src/core/session";

/** Drive a run frame by frame (16 ms), letting `onReveal` decide how to shoot. */
function play(seed: number, onReveal: (p: Peek, s: Session, now: number) => void, anchors = 6) {
  const s = new Session({ seed, anchors, now: 0 });
  const seen: Peek[] = [];
  for (let now = 0; now <= RUN_MS + 1000 && !s.over; now += 16) {
    for (const ev of s.update(now)) {
      if (ev.type === "reveal") {
        seen.push(ev.peek);
        onReveal(ev.peek, s, now);
      }
    }
  }
  return { s, seen };
}

describe("session", () => {
  it("runs countdown, three stages with breaks, then ends, in about 98 s", () => {
    expect(RUN_MS).toBe(COUNTDOWN_MS + 90_000 + 2 * BETWEEN_MS);
    const { s } = play(1, () => {});
    expect(s.over).toBe(true);
  });

  it("is deterministic for a seed", () => {
    const a = play(42, () => {}).seen.map((p) => [p.anchor, p.kind, p.revealAt]);
    const b = play(42, () => {}).seen.map((p) => [p.anchor, p.kind, p.revealAt]);
    const c = play(43, () => {}).seen.map((p) => [p.anchor, p.kind, p.revealAt]);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it("never peeks the same angle twice in a row and never ends a stage mid-peek", () => {
    const { seen } = play(7, () => {});
    for (let i = 1; i < seen.length; i++) expect(seen[i].anchor).not.toBe(seen[i - 1].anchor);
    let t = COUNTDOWN_MS;
    for (const st of STAGES) {
      const inStage = seen.filter((p) => p.stage === st.n);
      expect(inStage.length).toBeGreaterThan(5);
      for (const p of inStage) expect(p.hideAt).toBeLessThanOrEqual(t + st.durationMs);
      t += st.durationMs + BETWEEN_MS;
    }
  });

  it("counts opponents shown and hit per stage, adding up to the run totals", () => {
    const s = new Session({ seed: 11, anchors: 6, now: 0 });
    let k = 0;
    for (let now = 0; now < RUN_MS + 20_000; now += 16)
      for (const ev of s.update(now)) if (ev.type === "reveal" && k++ % 2 === 0) s.shoot(now + 200, { peekId: ev.peek.id, zone: "head" });
    const st = s.stats;
    expect(st.stagePeeks).toHaveLength(STAGES.length);
    expect(st.stagePeeks.reduce((a, b) => a + b, 0)).toBe(st.peeks);
    expect(st.stageHits.reduce((a, b) => a + b, 0)).toBe(st.hits);
    st.stagePeeks.forEach((n, i) => expect(st.stageHits[i]).toBeLessThanOrEqual(n));
    expect(st.stageHits.every((n) => n > 0)).toBe(true);
  });

  it("trades only from stage 2 on", () => {
    const { seen } = play(3, () => {});
    expect(seen.filter((p) => p.stage === 1 && p.kind === "trade")).toHaveLength(0);
    expect(seen.filter((p) => p.stage > 1 && p.kind === "trade").length).toBeGreaterThan(0);
  });

  it("scores an instant pre-aimed headshot at the full value and a late body shot at less", () => {
    const s = new Session({ seed: 5, anchors: 4, now: 0 });
    let peek: Peek | undefined;
    for (let now = 0; !peek; now += 16) for (const ev of s.update(now)) if (ev.type === "reveal") peek = ev.peek;
    const r = s.shoot(peek.revealAt, { peekId: peek.id, zone: "head" }, true);
    expect(r.hit).toBe(true);
    expect(r.points).toBe(POINTS.head + POINTS.speed + POINTS.preAim);
    expect(r.reactionMs).toBe(0);

    let late: Peek | undefined;
    for (let now = peek.revealAt; !late; now += 16) for (const ev of s.update(now)) if (ev.type === "reveal") late = ev.peek;
    const r2 = s.shoot(late.hideAt - 1, { peekId: late.id, zone: "body" });
    expect(r2.points).toBe(POINTS.body * 1);
  });

  it("refuses a shot before the reveal, after the hide, or on the wrong peek, and breaks the streak", () => {
    const s = new Session({ seed: 9, anchors: 4, now: 0 });
    let cue: Peek | undefined;
    for (let now = 0; !cue; now += 16) for (const ev of s.update(now)) if (ev.type === "cue") cue = ev.peek;
    expect(s.shoot(cue.cueAt, { peekId: cue.id, zone: "head" }).hit).toBe(false);
    expect(s.shoot(cue.revealAt, { peekId: cue.id + 1, zone: "head" }).hit).toBe(false);
    expect(s.shoot(cue.hideAt, { peekId: cue.id, zone: "head" }).hit).toBe(false);
    expect(s.streak).toBe(0);
    expect(s.stats.shots).toBe(3);
  });

  it("raises the multiplier every 4 hits up to x4", () => {
    expect([0, 3, 4, 7, 8, 12, 40].map(multiplierFor)).toEqual([1, 1, 2, 2, 3, 4, 4]);
  });

  it("an escaped opponent resets the streak", () => {
    let n = 0;
    const { s } = play(11, (p, sess) => {
      if (n++ < 5) sess.shoot(p.revealAt + 100, { peekId: p.id, zone: "body" });
    });
    expect(s.stats.bestStreak).toBe(5);
    expect(s.stats.escaped).toBeGreaterThan(0);
  });

  it("a perfect bot hits every peek and the summary adds up", () => {
    const { s, seen } = play(21, (p, sess) => sess.shoot(p.revealAt + 180, { peekId: p.id, zone: "head" }, true));
    const sum = summarize(s.stats);
    expect(sum.hits).toBe(seen.length);
    expect(sum.accuracy).toBe(1);
    expect(sum.medianReactionMs).toBe(180);
    expect(sum.preAimRate).toBe(1);
    expect(sum.tradesWon).toBe(sum.trades);
    expect(s.stats.escaped).toBe(0);
    expect(sum.score).toBeGreaterThan(30_000);
  });

  it("does not schedule anything while the page was frozen for a long time, beyond what fits", () => {
    const s = new Session({ seed: 2, anchors: 5, now: 0 });
    const evs = s.update(RUN_MS * 3);
    expect(s.over).toBe(true);
    expect(evs.filter((e) => e.type === "phase").length).toBeGreaterThan(0);
  });
});
