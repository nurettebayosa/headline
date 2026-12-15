import type { HitZone, Peek, PeekKind } from "./session";

/*
 * The player's best moment of the run, small enough to send to the big screen: which angle, when
 * the steps started, when the head showed, when the shot landed, and the crosshair's path around
 * it. The board replays it in the same 3D site, so it needs no video and works offline.
 */

export interface HitRecord {
  peek: Peek;
  at: number;
  zone: HitZone;
  preAimed: boolean;
  reactionMs: number;
}

export interface Clip {
  v: 1;
  name: string;
  anchor: number;
  kind: PeekKind;
  /** Width / height of the game screen: the replay must use the same view to match the path. */
  aspect: number;
  /** Times in ms from the start of the clip. */
  cue: number;
  reveal: number;
  hide: number;
  hit: number;
  end: number;
  reactionMs: number;
  preAimed: boolean;
  zone: HitZone;
  /** [t ms, x 0..1, y 0..1] of the crosshair, about every frame. */
  path: [number, number, number][];
}

/**
 * How a booth crowd would rank a moment, strictly in this order: a trade beats a hold, pre-aimed
 * beats a flick, a head beats a body, then the faster one. Reactions stay far below 100 000 ms.
 */
export function momentScore(h: HitRecord): number {
  return (h.peek.kind === "trade" ? 1e7 : 0) + (h.preAimed ? 1e6 : 0) + (h.zone === "head" ? 1e5 : 0) - Math.min(99_999, h.reactionMs);
}

export function pickBest(hits: readonly HitRecord[]): HitRecord | null {
  let best: HitRecord | null = null;
  for (const h of hits) if (!best || momentScore(h) > momentScore(best)) best = h;
  return best;
}

export const LEAD_MS = 700;
export const TAIL_MS = 900;

/**
 * Cut the clip out of the crosshair samples. `samples` is a flat [t, x, y, t, x, y, ...] buffer
 * in game time and pixels, `count` how many samples are in it.
 */
export function makeClip(h: HitRecord, samples: ArrayLike<number>, count: number, view: { w: number; h: number }, name: string): Clip {
  const start = Math.min(h.peek.cueAt, h.peek.revealAt - 400) - LEAD_MS;
  const stop = h.at + TAIL_MS;
  const path: [number, number, number][] = [];
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  for (let i = 0; i < count; i++) {
    const t = samples[i * 3];
    if (t < start || t > stop) continue;
    path.push([Math.round(t - start), r3(samples[i * 3 + 1] / view.w), r3(samples[i * 3 + 2] / view.h)]);
  }
  return {
    v: 1,
    name,
    anchor: h.peek.anchor,
    kind: h.peek.kind,
    aspect: Math.round((view.w / view.h) * 1000) / 1000,
    cue: Math.round(h.peek.cueAt - start),
    reveal: Math.round(h.peek.revealAt - start),
    hide: Math.round(h.peek.hideAt - start),
    hit: Math.round(h.at - start),
    end: Math.round(stop - start),
    reactionMs: Math.round(h.reactionMs),
    preAimed: h.preAimed,
    zone: h.zone,
    path,
  };
}

/** Replay speed at clip time t: real time, then slow motion from just before the reveal to just after the shot. */
export function rateAt(c: Clip, t: number): number {
  return t >= c.reveal - 120 && t <= c.hit + 160 ? 0.28 : 1;
}

/** The crosshair at clip time t, interpolated between samples. */
export function aimAt(c: Clip, t: number): { x: number; y: number } {
  const p = c.path;
  if (!p.length) return { x: 0.5, y: 0.45 };
  if (t <= p[0][0]) return { x: p[0][1], y: p[0][2] };
  for (let i = 1; i < p.length; i++) {
    if (p[i][0] >= t) {
      const [t0, x0, y0] = p[i - 1];
      const [t1, x1, y1] = p[i];
      const k = t1 === t0 ? 1 : (t - t0) / (t1 - t0);
      return { x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k };
    }
  }
  const last = p[p.length - 1];
  return { x: last[1], y: last[2] };
}

/** Plain-language caption: what made the moment. */
export function caption(c: Clip): string {
  const bits = [`${c.reactionMs} ms`];
  if (c.preAimed) bits.push("pre-aimed");
  bits.push(c.zone === "head" ? "headshot" : "body");
  if (c.kind === "trade") bits.push("trade");
  return bits.join(" · ");
}

/** A clip from storage or another window: trust nothing. */
export function isClip(x: unknown): x is Clip {
  const c = x as Clip;
  return (
    !!c && c.v === 1 && typeof c.name === "string" && Number.isInteger(c.anchor) && c.anchor >= 0 && c.anchor < 16 &&
    [c.aspect, c.cue, c.reveal, c.hide, c.hit, c.end, c.reactionMs].every((n) => typeof n === "number" && Number.isFinite(n)) &&
    c.aspect > 0.3 && c.aspect < 4 && c.end > c.hit && c.hit >= c.reveal && c.end < 20_000 &&
    Array.isArray(c.path) && c.path.length < 4000
  );
}
