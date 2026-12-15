/**
 * One player's run, as pure logic: what peeks when, how a click scores, what the run adds up to.
 * No DOM, no WebGL, no wall clock: the caller passes `now` in milliseconds, so the same seed
 * replays the same run (tests, the attract-mode bot and the soak test all rely on that).
 */
import { mulberry32, type Rng } from "./rng";

export type PeekKind = "peek" | "trade";
export type HitZone = "head" | "body";

export interface StageSpec {
  /** 1-based, shown to the player. */
  n: number;
  name: string;
  durationMs: number;
  /** How long an opponent stays exposed. */
  windowMs: number;
  /** Footstep cue this long before the reveal, panned toward the angle. */
  cueLeadMs: number;
  /** Quiet time between one peek ending and the next cue. */
  gapMs: [number, number];
  /** Share of peeks that are trades: a teammate is tagged and the shooter is exposed. */
  tradeShare: number;
}

/**
 * Tempo for people walking up to a booth, most of whom do not play shooters. A click reaction alone
 * has a median near 273 ms (Human Benchmark), and a click on a large 2D target takes about 450–550 ms.
 * Turning a first-person view onto a head 10–18 px across adds to that, so a newcomer needs roughly
 * a second. Stage 1 leaves room for that and for a breath between peeks; stage 3 still asks for
 * pre-aim (850 ms minus a reaction leaves little time to travel), which is the habit being taught.
 */
export const STAGES: readonly StageSpec[] = [
  { n: 1, name: "Hold", durationMs: 30_000, windowMs: 1400, cueLeadMs: 650, gapMs: [700, 1100], tradeShare: 0 },
  { n: 2, name: "Trade", durationMs: 30_000, windowMs: 1100, cueLeadMs: 500, gapMs: [500, 850], tradeShare: 0.35 },
  { n: 3, name: "Clutch", durationMs: 30_000, windowMs: 850, cueLeadMs: 380, gapMs: [350, 650], tradeShare: 0.45 },
];

export const COUNTDOWN_MS = 3000;
export const BETWEEN_MS = 2200;

export interface Peek {
  id: number;
  stage: number;
  kind: PeekKind;
  anchor: number;
  cueAt: number;
  revealAt: number;
  hideAt: number;
  /** Set once the peek is over. */
  outcome?: "hit" | "escaped";
}

export type Phase =
  | { kind: "countdown"; endsAt: number }
  | { kind: "stage"; stage: StageSpec; startedAt: number; endsAt: number }
  | { kind: "between"; next: StageSpec; endsAt: number }
  | { kind: "over"; at: number };

/** Things that happened during one update, in time order, for the renderer and the audio to act on. */
export type SessionEvent =
  | { type: "phase"; phase: Phase }
  | { type: "cue"; peek: Peek }
  | { type: "reveal"; peek: Peek }
  | { type: "escaped"; peek: Peek };

export interface ShotResult {
  hit: boolean;
  peek?: Peek;
  zone?: HitZone;
  reactionMs?: number;
  preAimed?: boolean;
  points: number;
  multiplier: number;
  streak: number;
}

export interface Stats {
  score: number;
  shots: number;
  hits: number;
  heads: number;
  preAimed: number;
  peeks: number;
  escaped: number;
  trades: number;
  tradesWon: number;
  bestStreak: number;
  reactions: number[];
  fastestTradeMs: number | null;
  /** Per stage (index 0 = stage 1): opponents shown and opponents hit, for playtest numbers. */
  stagePeeks: number[];
  stageHits: number[];
}

export const POINTS = {
  body: 100,
  head: 200,
  /** Scaled by how much of the window was left: instant = full bonus. */
  speed: 100,
  preAim: 50,
  trade: 100,
} as const;

/** x1 to x4: every 4 hits in a row without a miss or an escape raises it one step. */
export const multiplierFor = (streak: number) => 1 + Math.min(3, Math.floor(streak / 4));

export class Session {
  readonly seed: number;
  private readonly rng: Rng;
  private readonly anchors: number;
  phase: Phase;
  private stageIndex = 0;
  private nextId = 1;
  /** At most one live peek at a time: a booth player must always know where to look. */
  current: Peek | null = null;
  private nextCueAt = 0;
  private lastAnchor = -1;
  streak = 0;
  readonly stats: Stats = {
    score: 0,
    shots: 0,
    hits: 0,
    heads: 0,
    preAimed: 0,
    peeks: 0,
    escaped: 0,
    trades: 0,
    tradesWon: 0,
    bestStreak: 0,
    reactions: [],
    fastestTradeMs: null,
    stagePeeks: STAGES.map(() => 0),
    stageHits: STAGES.map(() => 0),
  };

  constructor(opts: { seed: number; anchors: number; now: number }) {
    if (opts.anchors < 2) throw new Error("a site needs at least two angles");
    this.seed = opts.seed;
    this.rng = mulberry32(opts.seed);
    this.anchors = opts.anchors;
    this.phase = { kind: "countdown", endsAt: opts.now + COUNTDOWN_MS };
  }

  get over() {
    return this.phase.kind === "over";
  }

  /** Advance to `now`. Call every frame; cheap when nothing is due. */
  update(now: number): SessionEvent[] {
    const out: SessionEvent[] = [];
    // A loop, not an if: a long frame (tab hidden, GC pause) can cross several boundaries at once.
    for (let guard = 0; guard < 64; guard++) {
      const before = out.length;
      this.step(now, out);
      if (out.length === before) break;
    }
    return out;
  }

  private step(now: number, out: SessionEvent[]) {
    const p = this.phase;
    if (p.kind === "countdown" && now >= p.endsAt) {
      this.enterStage(STAGES[0], p.endsAt, out);
      return;
    }
    if (p.kind === "between" && now >= p.endsAt) {
      this.enterStage(p.next, p.endsAt, out);
      return;
    }
    if (p.kind !== "stage") return;

    const cur = this.current;
    if (cur && !cur.outcome) {
      if (now >= cur.revealAt && !this.revealed.has(cur.id)) {
        this.revealed.add(cur.id);
        out.push({ type: "reveal", peek: cur });
        return;
      }
      if (now >= cur.hideAt) {
        cur.outcome = "escaped";
        this.stats.escaped++;
        this.streak = 0;
        out.push({ type: "escaped", peek: cur });
        this.current = null;
        this.nextCueAt = cur.hideAt + this.gap(p.stage);
        return;
      }
      return;
    }

    if (now >= p.endsAt) {
      this.current = null;
      this.stageIndex++;
      const next = STAGES[this.stageIndex];
      this.phase = next ? { kind: "between", next, endsAt: p.endsAt + BETWEEN_MS } : { kind: "over", at: p.endsAt };
      out.push({ type: "phase", phase: this.phase });
      return;
    }

    // Schedule the next peek only if it can finish inside the stage, so a stage never ends mid-peek.
    if (!this.current && now >= this.nextCueAt) {
      const s = p.stage;
      const cueAt = this.nextCueAt;
      const revealAt = cueAt + s.cueLeadMs;
      const hideAt = revealAt + s.windowMs;
      if (hideAt > p.endsAt) {
        this.nextCueAt = Infinity;
        return;
      }
      const peek: Peek = {
        id: this.nextId++,
        stage: s.n,
        kind: this.rng() < s.tradeShare ? "trade" : "peek",
        anchor: this.pickAnchor(),
        cueAt,
        revealAt,
        hideAt,
      };
      this.current = peek;
      this.stats.peeks++;
      this.stats.stagePeeks[peek.stage - 1]++;
      if (peek.kind === "trade") this.stats.trades++;
      out.push({ type: "cue", peek });
    }
  }

  private revealed = new Set<number>();

  private enterStage(stage: StageSpec, at: number, out: SessionEvent[]) {
    this.phase = { kind: "stage", stage, startedAt: at, endsAt: at + stage.durationMs };
    this.nextCueAt = at + 600; // a beat to settle the cursor
    this.current = null;
    out.push({ type: "phase", phase: this.phase });
  }

  private gap(s: StageSpec) {
    return s.gapMs[0] + this.rng() * (s.gapMs[1] - s.gapMs[0]);
  }

  private pickAnchor() {
    // Never the same angle twice in a row, so pre-aiming the last spot is not a free win.
    let a = Math.floor(this.rng() * (this.anchors - 1));
    if (a >= this.lastAnchor && this.lastAnchor >= 0) a++;
    this.lastAnchor = a;
    return a;
  }

  /**
   * A click. `hit` says what the ray met (the renderer does the picking); `preAimed` says whether the
   * crosshair was already resting on this angle when the opponent appeared.
   */
  shoot(now: number, hit: { peekId: number; zone: HitZone } | null, preAimed = false): ShotResult {
    const empty: ShotResult = { hit: false, points: 0, multiplier: multiplierFor(this.streak), streak: this.streak };
    if (this.phase.kind !== "stage") return empty;
    this.stats.shots++;
    const cur = this.current;
    const valid = hit && cur && !cur.outcome && cur.id === hit.peekId && now >= cur.revealAt && now < cur.hideAt;
    if (!valid || !cur || !hit) {
      this.streak = 0;
      return { ...empty, multiplier: 1, streak: 0 };
    }
    const window = cur.hideAt - cur.revealAt;
    const reactionMs = Math.max(0, now - cur.revealAt);
    const speed = Math.round(POINTS.speed * Math.max(0, 1 - reactionMs / window));
    const base = hit.zone === "head" ? POINTS.head : POINTS.body;
    const extra = (preAimed ? POINTS.preAim : 0) + (cur.kind === "trade" ? POINTS.trade : 0);
    this.streak++;
    const multiplier = multiplierFor(this.streak);
    const points = (base + speed + extra) * multiplier;

    cur.outcome = "hit";
    this.current = null;
    const s = (this.phase as Extract<Phase, { kind: "stage" }>).stage;
    this.nextCueAt = now + this.gap(s);

    const st = this.stats;
    st.score += points;
    st.hits++;
    st.stageHits[cur.stage - 1]++;
    if (hit.zone === "head") st.heads++;
    if (preAimed) st.preAimed++;
    st.reactions.push(reactionMs);
    st.bestStreak = Math.max(st.bestStreak, this.streak);
    if (cur.kind === "trade") {
      st.tradesWon++;
      st.fastestTradeMs = st.fastestTradeMs === null ? reactionMs : Math.min(st.fastestTradeMs, reactionMs);
    }
    return { hit: true, peek: cur, zone: hit.zone, reactionMs, preAimed, points, multiplier, streak: this.streak };
  }
}

export interface Summary {
  score: number;
  accuracy: number;
  medianReactionMs: number | null;
  preAimRate: number;
  headRate: number;
  hits: number;
  peeks: number;
  tradesWon: number;
  trades: number;
  fastestTradeMs: number | null;
  bestStreak: number;
}

export function summarize(st: Stats): Summary {
  const r = [...st.reactions].sort((a, b) => a - b);
  const median = r.length ? (r.length % 2 ? r[(r.length - 1) / 2] : (r[r.length / 2 - 1] + r[r.length / 2]) / 2) : null;
  return {
    score: st.score,
    accuracy: st.shots ? st.hits / st.shots : 0,
    medianReactionMs: median === null ? null : Math.round(median),
    preAimRate: st.hits ? st.preAimed / st.hits : 0,
    headRate: st.hits ? st.heads / st.hits : 0,
    hits: st.hits,
    peeks: st.peeks,
    tradesWon: st.tradesWon,
    trades: st.trades,
    fastestTradeMs: st.fastestTradeMs === null ? null : Math.round(st.fastestTradeMs),
    bestStreak: st.bestStreak,
  };
}

/** Total length of a run from the click on Play to the score screen. */
export const RUN_MS = COUNTDOWN_MS + STAGES.reduce((t, s) => t + s.durationMs, 0) + BETWEEN_MS * (STAGES.length - 1);
