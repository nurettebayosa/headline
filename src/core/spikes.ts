/**
 * The soak's slow-frame log, as pure logic: frames over SPIKE_MS, and the evidence that can explain
 * them (long animation frames, long tasks, a late heartbeat timer), matched by time. The browser
 * hands that evidence over late and in no fixed order relative to the frame that saw the gap, so
 * whichever side arrives second looks for the other. See docs/soak-spikes.md for how to read it.
 */

/** A frame this long (rAF to rAF, real ms) is a spike: three frames lost at 60 Hz. */
export const SPIKE_MS = 50;
/** Evidence kept for spikes that are seen after it arrives. */
const KEEP_EVIDENCE = 64;
/** Per spike, so one bad minute cannot grow the log without bound. */
const MAX_EVIDENCE = 8;

export type Evidence = {
  kind: "loaf" | "longtask" | "timer";
  /** performance.now() ms. */
  start: number;
  ms: number;
  /** LoAF: time blocking input, time in scripts, time from render start to the end, longest scripts. */
  blockingMs?: number;
  scriptMs?: number;
  renderMs?: number;
  scripts?: string[];
  /** longtask: Chromium's attribution name ("self", "unknown", ...). */
  name?: string;
};

export type Spike = {
  /** Soak run number (1-based); the end screen and title after a run keep its number. */
  run: number;
  /** The gap, rAF to rAF. */
  ms: number;
  /** performance.now() at the start and end of the gap. */
  start: number;
  end: number;
  /** Epoch ms at the start of the gap, to line up with the board page and host logs. */
  at: number;
  /** Game mode and phase during the gap. */
  mode: string;
  phase: string;
  sinceRunMs: number;
  /** How long the frame that opened the gap spent in our own code and three.js draw calls. */
  prevWorkMs: number;
  /** How long the frame after the gap took: the catch-up of everything that came due meanwhile. */
  workMs: number | null;
  heapBeforeMB: number | null;
  heapAfterMB: number | null;
  /** Compiled shader programs before and after the gap. */
  programsBefore: number;
  programsAfter: number;
  evidence: Evidence[];
};

export const round1 = (v: number) => Math.round(v * 10) / 10;

export function overlaps(s: { start: number; end: number }, e: { start: number; ms: number }) {
  return e.start < s.end && e.start + e.ms > s.start;
}

export class SpikeLog {
  readonly spikes: Spike[] = [];
  private readonly recent: Evidence[] = [];

  constructor(private readonly maxSpikes = 2000) {}

  /** Spikes must arrive in time order (one per frame, as the frame loop sees them). */
  addSpike(s: Spike): boolean {
    if (this.spikes.length >= this.maxSpikes) return false;
    for (const e of this.recent) if (overlaps(s, e)) attach(s, e);
    this.spikes.push(s);
    return true;
  }

  addEvidence(e: Evidence) {
    this.recent.push(e);
    if (this.recent.length > KEEP_EVIDENCE) this.recent.shift();
    // Spikes are ordered by end: once one ends before this evidence starts, so do all earlier ones.
    for (let i = this.spikes.length - 1; i >= 0 && this.spikes[i].end > e.start; i--) {
      if (overlaps(this.spikes[i], e)) attach(this.spikes[i], e);
    }
  }
}

function attach(s: Spike, e: Evidence) {
  if (s.evidence.length < MAX_EVIDENCE && !s.evidence.includes(e)) s.evidence.push(e);
}

/** The parts of a PerformanceLongAnimationFrameTiming entry the log uses (not in every DOM lib yet). */
export type LoafScriptLike = {
  duration: number;
  invoker?: string;
  invokerType?: string;
  sourceURL?: string;
  sourceFunctionName?: string;
  sourceCharPosition?: number;
};
export type LoafLike = {
  startTime: number;
  duration: number;
  blockingDuration?: number;
  renderStart?: number;
  scripts?: readonly LoafScriptLike[];
};

export function loafEvidence(e: LoafLike): Evidence {
  const scripts = [...(e.scripts ?? [])].sort((a, b) => b.duration - a.duration);
  const end = e.startTime + e.duration;
  return {
    kind: "loaf",
    start: round1(e.startTime),
    ms: round1(e.duration),
    blockingMs: round1(e.blockingDuration ?? 0),
    scriptMs: round1(scripts.reduce((t, s) => t + s.duration, 0)),
    renderMs: e.renderStart ? round1(end - e.renderStart) : 0,
    // File and character position, not just the name: function names are mangled in a production build.
    scripts: scripts.slice(0, 3).map((s) => {
      const file = (s.sourceURL ?? "").split("/").pop() || "?";
      return `${round1(s.duration)} ms ${s.invokerType ?? "?"} ${s.invoker ?? "?"} ${file}:${s.sourceCharPosition ?? -1} ${s.sourceFunctionName || "?"}`;
    }),
  };
}
