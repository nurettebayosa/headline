import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/800.css";
import "@fontsource/jetbrains-mono/500.css";
import "./style.css";
import { World, ANCHORS } from "./game/world";
import { Sfx } from "./game/audio";
import { Session, summarize, type Peek, type Summary } from "./core/session";
import { ALPHABET, NAME_LEN, cleanName, dayKey, rankOf, top, type Entry } from "./core/board";
import { allEntries, announce, eventName, listen, saveEntry, toBeat } from "./board/store";
import { beatLine, tierOf } from "./core/tobeat";
import { mulberry32 } from "./core/rng";
import { coachTip } from "./core/coach";
import { cardLink, cardOf } from "./core/card";
import { qrSvg } from "./core/qr";
import { makeClip, pickBest, type Clip, type HitRecord } from "./core/highlight";
import { registerOffline } from "./sw-register";
import { SPIKE_MS, SpikeLog, loafEvidence, round1, type LoafLike, type Spike } from "./core/spikes";

/*
 * One page, one loop. Everything that waits is a deadline checked in the frame loop, never a
 * setTimeout, so a reset between players cannot leave a stray timer behind.
 */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const world = new World(canvas);
const sfx = new Sfx();

const ui = {
  hud: $("hud"),
  score: $("score"),
  mult: $("mult"),
  streak: $("streak"),
  stageName: $("stage-name"),
  stageBar: $("stage-bar"),
  banner: $("banner"),
  pops: $("pops"),
  cross: $("crosshair"),
  hitmark: $("hitmark"),
  edge: $("edge"),
  title: $("title"),
  end: $("end"),
  demoTag: $("demo-tag"),
  todayList: $("today-list"),
  endScore: $("end-score"),
  endRank: $("end-rank"),
  skills: $("skills"),
  coach: $("coach"),
  slots: $("slots"),
  keys: $("keys"),
  save: $<HTMLButtonElement>("save"),
  del: $<HTMLButtonElement>("del"),
  initialsWrap: $("initials-wrap"),
  after: $("after"),
  mute: $<HTMLButtonElement>("mute"),
  play: $<HTMLButtonElement>("play"),
  feed: $("feed"),
  lock: $("lock"),
  eventTag: $("event-tag"),
  take: $("take"),
  qr: $("qr"),
  next: $<HTMLButtonElement>("next"),
  tobeat: $("tobeat"),
  tobeatName: $("tobeat-name"),
  tobeatScore: $("tobeat-score"),
  pcard: $("pcard"),
  endTier: $("end-tier"),
  endBeat: $("end-beat"),
};

/**
 * Touch screens tap the head directly (phones, tablets): the view stays still and a tap is the shot.
 * A finger covers far more than a mouse pointer, so a tap also counts within TOUCH_SLOP pixels.
 */
let touch = matchMedia("(pointer: coarse)").matches;
const TOUCH_SLOP = 22;
function setTouch(on: boolean) {
  touch = on;
  document.body.classList.toggle("touch", on);
}
setTouch(touch);

/*
 * Test switches, read once from the URL and harmless in a real booth (nobody types a query string
 * on a kiosk): ?speed=N runs the game clock N times faster; ?soak=N makes a bot play N full runs
 * in a row through the real end screen, idle save and title, logging memory and frame times.
 */
const params = new URLSearchParams(location.search);
const SPEED = Math.min(40, Math.max(1, Number(params.get("speed")) || 1));
const SOAK = Math.max(0, Math.floor(Number(params.get("soak")) || 0));
/** ?nolock: aim with the free cursor instead of pointer lock (automated tests, kiosks without lock). */
const LOCK = !params.has("nolock") && "requestPointerLock" in HTMLElement.prototype;
const T0 = performance.now();
const clock = () => (SPEED === 1 ? performance.now() : T0 + (performance.now() - T0) * SPEED);

/** Attract mode starts after this long on the title screen with nobody touching anything. */
const ATTRACT_AFTER_MS = 20_000;
/** Score screen with no input for this long: save under FAN and go back to the title. */
const END_IDLE_MS = 30_000;
/** After saving, the confirmation stays this long, then the next player gets a fresh title. */
/** Long enough to get a phone out and scan the card; "Next player" skips it. */
const AFTER_SAVE_MS = 20_000;
/** How close the crosshair must rest to a head, at the reveal, to count as pre-aimed. */
const PRE_AIM_PX = () => Math.max(26, Math.min(view.w, view.h) * 0.035);

type Mode =
  | { kind: "title"; since: number }
  | { kind: "attract"; session: Session; bot: Bot }
  | { kind: "run"; session: Session; bot?: Bot }
  | { kind: "end"; summary: Summary; entry: Entry; since: number; saved: boolean; savedAt: number; clip: Clip | null };

let mode: Mode = { kind: "title", since: clock() };
const view = { w: 1, h: 1 };
const cursor = { x: -100, y: -100, seen: false };
/**
 * Where the player aims, in the pixels of the fixed reference view. The camera turns toward it and
 * the crosshair stays in the centre of the screen. With pointer lock, mouse movement moves it; without,
 * it follows the cursor. `shown` is the aim of the frame on screen now: a click hits what it shows.
 */
const look = { x: 0, y: 0 };
const shown = { x: 0, y: 0 };
const locked = () => document.pointerLockElement === canvas;
function lockPointer() {
  if (!LOCK || touch || locked()) return;
  // Raw mouse input where the browser offers it; otherwise the plain lock.
  const req = canvas.requestPointerLock({ unadjustedMovement: true }) as Promise<void> | undefined;
  req?.catch(() => canvas.requestPointerLock()?.catch?.(() => {}));
}
function centreAim() {
  look.x = shown.x = view.w / 2;
  look.y = shown.y = view.h / 2;
}
let preAimed = new Set<number>();
let lastLive = 0;
let lastFrame = clock();
/** The crosshair path of the current run, [t, x, y] per frame, preallocated: a run allocates nothing per frame. */
const AIM_MAX = 8000;
const aimBuf = new Float64Array(AIM_MAX * 3);
let aimCount = 0;
const hitLog: HitRecord[] = [];
const HIGHLIGHT_KEY = "headline-highlight";
type ShotLog = { sinceReveal: number | null; beforeHide: number | null; picked: string | null; hit: boolean; kind: string | null; stage: number };
let lastShot: ShotLog | null = null;

// ---------- layout ----------
function resize() {
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  world.resize(view.w, view.h);
}
window.addEventListener("resize", resize);
resize();

// ---------- input ----------
window.addEventListener("pointermove", (ev) => {
  cursor.x = ev.clientX;
  cursor.y = ev.clientY;
  cursor.seen = true;
  if (locked()) {
    look.x = Math.min(view.w, Math.max(0, look.x + ev.movementX));
    look.y = Math.min(view.h, Math.max(0, look.y + ev.movementY));
  } else {
    look.x = ev.clientX;
    look.y = ev.clientY;
  }
  if (mode.kind === "title") mode.since = clock();
  if (mode.kind === "end") mode.since = clock();
});

canvas.addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0) return;
  ev.preventDefault();
  sfx.unlock();
  if ((ev.pointerType === "touch" || ev.pointerType === "pen") !== touch) setTouch(ev.pointerType !== "mouse");
  cursor.x = ev.clientX;
  cursor.y = ev.clientY;
  if (mode.kind === "run" && !mode.bot && touch) {
    fire(mode.session, ev.clientX, ev.clientY, clock(), false, TOUCH_SLOP);
  } else if (mode.kind === "run" && !mode.bot) {
    lockPointer();
    fire(mode.session, shown.x, shown.y, clock(), false);
  }
  else if (mode.kind === "attract" || mode.kind === "title") startRun();
});
ui.play.addEventListener("click", () => {
  sfx.unlock();
  startRun();
});
ui.demoTag.addEventListener("click", () => {
  sfx.unlock();
  startRun();
});
ui.mute.addEventListener("click", () => {
  sfx.muted = !sfx.muted;
  ui.mute.setAttribute("aria-pressed", String(sfx.muted));
  ui.mute.textContent = sfx.muted ? "Sound off" : "Sound on";
});
// Kiosk safety: a right click or a stray context menu should never pull a player out of the game.
window.addEventListener("contextmenu", (ev) => ev.preventDefault());

// ---------- runs ----------
function newSession(now: number) {
  // Seeded from the clock: every player gets a different run, every run can be replayed from its seed.
  return new Session({ seed: (Math.random() * 2 ** 31) >>> 0, anchors: ANCHORS.length, now });
}

function startRun(bot = false) {
  const now = clock();
  resetRunUi();
  const session = newSession(now);
  mode = bot ? { kind: "run", session, bot: new Bot(session.seed) } : { kind: "run", session };
  if (!bot) {
    lockPointer();
    if (LOCK) centreAim();
  }
  aimCount = 0;
  hitLog.length = 0;
  ui.title.hidden = true;
  ui.end.hidden = true;
  ui.demoTag.hidden = true;
  ui.hud.hidden = false;
  document.body.classList.add("playing");
  sfx.click();
}

function resetRunUi() {
  preAimed = new Set();
  world.setPeek(null);
  world.setZoom(-1, 0);
  ui.pops.replaceChildren();
  ui.feed.replaceChildren();
  ui.score.textContent = "0";
  ui.mult.textContent = "x1";
  ui.streak.textContent = "streak 0";
  ui.stageBar.style.transform = "scaleX(0)";
  ui.banner.hidden = true;
  ui.cross.classList.remove("hot");
}

/**
 * The title's picture: an opponent peeking from the stack in the middle of the site, with a reticle
 * locked on the head. The whole game in one frame: hold the angle, hit the head.
 */
const TITLE_ANCHOR = 4;
function titlePeek() {
  const now = clock();
  world.setPeek({ id: -1, stage: 1, kind: "peek", anchor: TITLE_ANCHOR, cueAt: now - 3000, revealAt: now - 2500, hideAt: now + 1e12 });
  // Push in on the angle, as the replay's kill-cam does, so the opponent is the picture.
  world.setZoom(TITLE_ANCHOR, 0.72);
}

function toTitle() {
  const t = performance.now();
  resetRunUi();
  titlePeek();
  mode = { kind: "title", since: clock() };
  ui.title.hidden = false;
  ui.end.hidden = true;
  ui.hud.hidden = true;
  ui.demoTag.hidden = true;
  document.body.classList.remove("playing");
  announce({ type: "idle" });
  void renderToday();
  if (SOAK) soak.titleMs = performance.now() - t;
}

function startAttract(now: number) {
  resetRunUi();
  const session = newSession(now);
  mode = { kind: "attract", session, bot: new Bot(session.seed) };
  ui.title.hidden = true;
  ui.hud.hidden = false;
  ui.demoTag.hidden = false;
}

/** Reduced motion keeps the information (the marker still shows) and drops the movement. */
const calm = matchMedia("(prefers-reduced-motion: reduce)");
/** What the feel layer drew, for the e2e check that the marker lands where the shot did. */
const feelLog = { shots: 0, marks: 0, heads: 0, edges: 0, lastMark: null as { x: number; y: number } | null };

/**
 * Shot feel, all of it in the overlay: the crosshair kicks open, a hit draws a marker where the shot
 * landed. The 3D camera never moves at the moment of a shot, because a camera that moves under the
 * cursor once made shots land beside the crosshair (design direction v2, problem 2).
 */
function shotFeel(x: number, y: number, hit: boolean, head: boolean) {
  feelLog.shots++;
  if (!calm.matches) ui.cross.animate([{ scale: "1.45" }, { scale: "1" }], { duration: 120, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  if (!hit) return;
  feelLog.marks++;
  if (head) feelLog.heads++;
  feelLog.lastMark = { x, y };
  ui.hitmark.className = head ? "head" : "";
  ui.hitmark.style.transform = `translate(${x}px, ${y}px)`;
  const frames = calm.matches
    ? [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }]
    : [{ opacity: 1, scale: "0.6" }, { opacity: 1, scale: "1", offset: 0.22 }, { opacity: 1, scale: "1", offset: 0.6 }, { opacity: 0, scale: "1.12" }];
  ui.hitmark.animate(frames, { duration: head ? 340 : 240, easing: "ease-out" });
}

/** A teammate goes down: the screen edge flushes coral once. */
function tradeFeel() {
  feelLog.edges++;
  ui.edge.animate(calm.matches ? [{ opacity: 0.6 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 0 }], { duration: 750, easing: "ease-out" });
}

/** A click at (x, y): the world picks, the session scores, the HUD reacts. */
function fire(session: Session, x: number, y: number, now: number, quiet: boolean, slop = 0) {
  const peek = session.current;
  const pick = slop > 0 ? pickNear(x, y, slop, now) : world.pick(x, y, view.w, view.h, now);
  const res = session.shoot(now, pick && peek ? { peekId: peek.id, zone: pick.zone } : null, !!peek && preAimed.has(peek.id));
  if (!quiet) lastShot = { sinceReveal: peek ? Math.round(now - peek.revealAt) : null, beforeHide: peek ? Math.round(peek.hideAt - now) : null, picked: pick?.zone ?? null, hit: res.hit, kind: peek?.kind ?? null, stage: session.phase.kind === "stage" ? session.phase.stage.n : 0 };
  if (!quiet) sfx.shot();
  world.hitFlash();
  // The demo bot gets the same feel at its own aim point, so the attract loop (and the soak) show and exercise it.
  shotFeel(quiet ? x : touch ? x : view.w / 2, quiet ? y : touch ? y : view.h / 2, !!(res.hit && res.peek), res.zone === "head");
  if (res.hit && res.peek) {
    world.burst();
    if (mode.kind === "run") hitLog.push({ peek: res.peek, at: now, zone: res.zone ?? "body", preAimed: !!res.preAimed, reactionMs: res.reactionMs ?? 0 });
    if (!quiet) sfx.hit(res.zone === "head", res.streak);
    const tags = [res.zone === "head" ? "Head" : "Body"];
    if (res.preAimed) tags.push("Pre-aimed");
    if (res.peek.kind === "trade") tags.push("Traded");
    // Under the crosshair, which is always the centre of the screen.
    if (!quiet) feed(`<b${res.zone === "head" ? ' class="head"' : ""}>${res.zone === "head" ? "Head" : "Body"}</b><span>${ANCHORS[res.peek.anchor].label}</span><em>${Math.round(res.reactionMs ?? 0)} ms</em>`);
    pop(touch ? x : view.w / 2, touch ? y : view.h / 2, `+${res.points}`, `${tags.join(" · ")} · ${Math.round(res.reactionMs ?? 0)} ms`, res.zone === "head");
    ui.cross.classList.add("hot");
  } else if (!quiet) {
    sfx.miss();
  }
  hud(session);
}

/** A tap's pick: the exact point first, then a ring around it; a head anywhere in reach wins. */
function pickNear(x: number, y: number, slop: number, now: number) {
  let best = world.pick(x, y, view.w, view.h, now);
  if (best?.zone === "head") return best;
  for (const r of [slop * 0.5, slop]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const p = world.pick(x + Math.cos(a) * r, y + Math.sin(a) * r, view.w, view.h, now);
      if (p?.zone === "head") return p;
      best ??= p;
    }
  }
  return best;
}

/** One line in the kill feed, newest on top, four at most. */
function feed(html: string, miss = false) {
  const li = document.createElement("li");
  if (miss) li.className = "miss";
  li.innerHTML = html;
  ui.feed.prepend(li);
  while (ui.feed.childElementCount > 4) ui.feed.lastElementChild?.remove();
}

function pop(x: number, y: number, big: string, small: string, head: boolean) {
  const el = document.createElement("div");
  el.className = "pop" + (head ? " head" : "");
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.innerHTML = `<b>${big}</b><span>${small}</span>`;
  el.addEventListener("animationend", () => el.remove(), { once: true });
  ui.pops.append(el);
  // Cap what can pile up if animations never end (a hidden tab stops them).
  while (ui.pops.childElementCount > 8) ui.pops.firstElementChild?.remove();
}

function hud(session: Session) {
  ui.score.textContent = session.stats.score.toLocaleString("en-US");
  ui.mult.textContent = `x${1 + Math.min(3, Math.floor(session.streak / 4))}`;
  ui.streak.textContent = `streak ${session.streak}`;
}

function banner(text: string, sub = "", cls = "") {
  ui.banner.className = cls;
  ui.banner.innerHTML = `<b>${text}</b>${sub ? `<span>${sub}</span>` : ""}`;
  ui.banner.hidden = false;
}

const STAGE_HINT: Record<number, string> = {
  1: "Rest your crosshair on the rings. Click before they hide.",
  2: "A teammate goes down: the shooter is exposed. Trade them.",
  3: "Faster peeks, no rings. Listen for the footsteps.",
};

/** Session events → visuals and sound. Shared by real runs and the attract-mode bot. */
function drive(session: Session, now: number, quiet: boolean, bot?: Bot) {
  for (const ev of session.update(now)) {
    if (ev.type === "phase") {
      const p = ev.phase;
      if (p.kind === "stage") {
        banner(`Stage ${p.stage.n} · ${p.stage.name}`, STAGE_HINT[p.stage.n], "stage-in");
        ui.stageName.textContent = `Stage ${p.stage.n} · ${p.stage.name}`;
        if (!quiet) sfx.stage();
      } else if (p.kind === "between") {
        banner("Stage clear", `Next: ${p.next.name}`, "clear");
        world.setPeek(null);
      } else if (p.kind === "over") {
        world.setPeek(null);
        if (mode.kind === "attract") {
          // The demo loops: a fresh bot run, still no input needed.
          startAttract(now);
        } else {
          finishRun(session, now);
        }
        return;
      }
    } else if (ev.type === "cue") {
      world.setPeek(ev.peek);
      if (!quiet) sfx.steps(world.panFor(ev.peek.anchor), ev.peek.revealAt - ev.peek.cueAt);
      bot?.cue(ev.peek, now);
    } else if (ev.type === "reveal") {
      const head = world.headOnScreen(ev.peek.anchor, view.w, view.h);
      const aim = bot ? bot.pos : shown;
      if (Math.hypot(aim.x - head.x, aim.y - head.y) <= PRE_AIM_PX()) preAimed.add(ev.peek.id);
      if (ev.peek.kind === "trade") {
        if (!quiet) sfx.tagged();
        banner("Trade!", "Teammate down. Hit the shooter.", "flash");
        tradeFeel();
      }
      bot?.reveal(ev.peek, now, head);
    } else if (ev.type === "escaped") {
      if (!quiet) sfx.escaped(world.panFor(ev.peek.anchor));
      const seen = world.headInView(ev.peek.anchor, view.w, view.h);
      if (!quiet) feed(`<b>Missed</b><span>${ANCHORS[ev.peek.anchor].label}</span>`, true);
      pop(seen.x, seen.y, "Missed", ev.peek.kind === "trade" ? "They got away" : "Too slow", false);
      hud(session);
    }
  }
  // The stage banner shows briefly, then gets out of the way.
  const p = session.phase;
  if (p.kind === "stage") {
    const t = (now - p.startedAt) / p.stage.durationMs;
    ui.stageBar.style.transform = `scaleX(${Math.min(1, Math.max(0, t))})`;
    if (now - p.startedAt > 1600 && ui.banner.classList.contains("stage-in")) ui.banner.hidden = true;
    if (ui.banner.classList.contains("flash") && session.current?.kind !== "trade") ui.banner.hidden = true;
  } else if (p.kind === "countdown") {
    const left = Math.ceil((p.endsAt - now) / 1000);
    const label = String(Math.max(1, left));
    if (ui.banner.textContent !== label) {
      banner(label, "", "count");
      if (!quiet) sfx.tick();
    }
  }
}

function finishRun(session: Session, now: number) {
  if (locked()) document.exitPointerLock();
  const summary = summarize(session.stats);
  const t = Date.now();
  const entry: Entry = {
    id: `${t}-${session.seed}`,
    name: "FAN",
    score: summary.score,
    day: dayKey(t),
    at: t,
    medianReactionMs: summary.medianReactionMs,
    preAimRate: summary.preAimRate,
    accuracy: summary.accuracy,
    stagePeeks: [...session.stats.stagePeeks],
    stageHits: [...session.stats.stageHits],
  };
  const best = pickBest(hitLog);
  const clip = best ? makeClip(best, aimBuf, aimCount, view, "FAN") : null;
  mode = { kind: "end", summary, entry, since: now, saved: false, savedAt: 0, clip };
  ui.hud.hidden = true;
  ui.banner.hidden = true;
  document.body.classList.remove("playing");
  sfx.fanfare();
  showEnd(summary, entry);
}

// ---------- score screen ----------
let typed = "";

function showEnd(s: Summary, entry: Entry) {
  ui.end.hidden = false;
  ui.feed.replaceChildren();
  ui.endScore.textContent = s.score.toLocaleString("en-US");
  ui.initialsWrap.hidden = false;
  ui.take.hidden = true;
  ui.qr.replaceChildren();
  typed = "";
  renderSlots();
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  // Three that teach on top, three that count below.
  const rows: [string, string, string][] = [
    ["Pre-aimed", pct(s.preAimRate), "crosshair already on the angle"],
    ["Reaction", s.medianReactionMs === null ? "–" : `${s.medianReactionMs} ms`, "median, reveal to hit"],
    ["Headshots", pct(s.headRate), "of hits"],
    ["Trades", `${s.tradesWon}/${s.trades}`, "teammates avenged"],
    ["Accuracy", pct(s.accuracy), "of clicks"],
    ["Best streak", String(s.bestStreak), `of ${s.peeks} peeks`],
  ];
  const tier = tierOf(s.score);
  ui.pcard.dataset.tier = tier.name;
  ui.endTier.textContent = tier.name;
  const line = beatLine(s.score, toBeat());
  ui.endBeat.hidden = !line;
  ui.endBeat.classList.toggle("won", !!line?.beat);
  ui.endBeat.textContent = line?.text ?? "";
  ui.skills.innerHTML = rows.map(([k, v, d]) => `<div><dt>${k}</dt><dd><b>${v}</b><span>${d}</span></dd></div>`).join("");
  ui.coach.textContent = coachTip(s);
  void allEntries().then((list) => {
    const rank = rankOf(list, entry);
    const today = list.filter((e) => e.day === entry.day).length + 1;
    ui.endRank.textContent = rank === 1 ? `Top score today` : `#${rank} of ${today} today`;
    ui.endRank.hidden = false;
  });
}

function renderSlots() {
  const spans = ui.slots.querySelectorAll("span");
  spans.forEach((s, i) => {
    s.textContent = typed[i] ?? "";
    s.classList.toggle("next", i === typed.length);
  });
  ui.save.disabled = typed.length === 0;
  ui.del.disabled = typed.length === 0;
}

for (const ch of ALPHABET) {
  const b = document.createElement("button");
  b.className = "key";
  b.textContent = ch;
  b.addEventListener("click", () => {
    if (mode.kind !== "end" || mode.saved || typed.length >= NAME_LEN) return;
    typed += ch;
    sfx.click();
    renderSlots();
  });
  ui.keys.append(b);
}
ui.del.addEventListener("click", () => {
  typed = typed.slice(0, -1);
  renderSlots();
});
ui.save.addEventListener("click", () => void save(typed));
ui.next.addEventListener("click", () => {
  if (mode.kind === "end" && mode.saved) toTitle();
});

async function save(name: string) {
  if (mode.kind !== "end" || mode.saved) return;
  const m = mode;
  m.saved = true;
  m.savedAt = clock();
  m.entry.name = cleanName(name || "FAN");
  await saveEntry(m.entry);
  if (m.clip) {
    // The big screen replays this player's best moment until the next one saves.
    m.clip.name = m.entry.name;
    try {
      localStorage.setItem(HIGHLIGHT_KEY, JSON.stringify(m.clip));
    } catch {
      /* storage full or blocked: the live message below still reaches an open board */
    }
    announce({ type: "highlight", clip: m.clip });
  }
  const list = await allEntries();
  const rank = rankOf(list, m.entry);
  const players = list.filter((e) => e.day === m.entry.day).length;
  ui.initialsWrap.hidden = true;
  ui.after.textContent = `${m.entry.name} is #${rank} today.`;
  // The skill card rides in the link itself, so the phone needs no account and the booth no server.
  const link = cardLink(cardOf(m.summary, m.entry.name, rank, Math.max(rank, players), m.entry.day, eventName()));
  ui.qr.innerHTML = qrSvg(link);
  ui.qr.dataset.link = link;
  $<HTMLAnchorElement>("card-link").href = link;
  ui.take.hidden = false;
}

async function renderToday() {
  const list = await allEntries();
  const best = top(list, 3, dayKey(Date.now()));
  ui.todayList.innerHTML = best.length
    ? best.map((e, i) => `<li><span class="r">${i + 1}</span><span class="n">${e.name}</span><span class="s">${e.score.toLocaleString("en-US")}</span></li>`).join("")
    : `<li class="empty">No runs yet today.</li>`;
  // The target: the one staff set (a pro, the house), else today's leader, else an open invitation.
  const set = toBeat();
  const lead = best[0];
  const target = set ?? (lead ? { name: lead.name, score: lead.score } : null);
  ui.tobeat.classList.toggle("empty", !target);
  ui.tobeatName.textContent = target ? target.name : "Be the first";
  ui.tobeatScore.textContent = target ? target.score.toLocaleString("en-US") : "";
}
listen((m) => {
  if (m.type === "event") showEvent();
  else if (mode.kind === "title" || m.type === "tobeat") void renderToday();
});

/** The event's name over the title, set from the board's staff panel. */
function showEvent() {
  const name = eventName();
  ui.eventTag.textContent = name;
  ui.eventTag.hidden = !name;
}
showEvent();

// ---------- attract-mode bot ----------
/** Plays like a decent human: reacts after a delay, flicks with an ease, sometimes misses. */
class Bot {
  pos = { x: 0, y: 0 };
  private from = { x: 0, y: 0 };
  private to = { x: 0, y: 0 };
  private moveStart = 0;
  private moveDur = 1;
  private fireAt = Infinity;
  private target: Peek | null = null;
  private readonly rng: () => number;

  constructor(seed: number) {
    this.rng = mulberry32(seed ^ 0x9e3779b9);
    this.pos = { x: view.w / 2, y: view.h * 0.45 };
    this.from = { ...this.pos };
    this.to = { ...this.pos };
  }

  cue(p: Peek, now: number) {
    // Hears the steps and pre-aims the angle about half the time.
    if (this.rng() < 0.5) this.moveTo(world.headOnScreen(p.anchor, view.w, view.h), now, 260);
  }

  reveal(p: Peek, now: number, head: { x: number; y: number }) {
    this.target = p;
    const react = 160 + this.rng() * 170;
    const off = this.rng() < 0.75 ? 0 : 26;
    this.moveTo({ x: head.x + (this.rng() - 0.5) * 6, y: head.y + off + 4 }, now + react * 0.4, react * 0.6);
    this.fireAt = now + react + 15;
  }

  private moveTo(to: { x: number; y: number }, at: number, dur: number) {
    this.from = { ...this.pos };
    this.to = to;
    this.moveStart = at;
    this.moveDur = Math.max(1, dur);
  }

  update(now: number, session: Session) {
    const k = Math.min(1, Math.max(0, (now - this.moveStart) / this.moveDur));
    const e = 1 - Math.pow(1 - k, 3);
    this.pos.x = this.from.x + (this.to.x - this.from.x) * e;
    this.pos.y = this.from.y + (this.to.y - this.from.y) * e;
    if (now >= this.fireAt && this.target) {
      this.fireAt = Infinity;
      this.target = null;
      fire(session, this.pos.x, this.pos.y, now, true);
    }
  }
}

// ---------- soak test (?soak=N) ----------
type SoakRow = {
  run: number;
  score: number;
  heapMB: number | null;
  frameP95: number;
  frameP99: number;
  frameWorst: number;
  resetMs: number;
  geometries: number;
  textures: number;
  programs: number;
  sceneObjects: number;
};
const spikeLog = new SpikeLog();
const soak = { done: 0, closed: false, frames: [] as number[], lastReal: 0, score: 0, titleMs: 0, startMs: 0, rows: [] as SoakRow[], spikes: spikeLog.spikes };

function soakRecord() {
  const f = [...soak.frames].sort((a, b) => a - b);
  const q = (p: number) => (f.length ? f[Math.min(f.length - 1, Math.floor(f.length * p))] : 0);
  let objects = 0;
  world.scene.traverse(() => objects++);
  // Collect first (the soak launches Chromium with --expose-gc), so the sample is what the page
  // keeps, not how far V8 let garbage pile up before its next sweep. The frame list is reset after
  // this, so the pause never counts as a game frame.
  (window as unknown as { gc?: () => void }).gc?.();
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  soak.rows.push({
    run: soak.done,
    score: soak.score,
    heapMB: heap ? Math.round((heap / 2 ** 20) * 10) / 10 : null,
    frameP95: Math.round(q(0.95) * 10) / 10,
    frameP99: Math.round(q(0.99) * 10) / 10,
    frameWorst: Math.round((f[f.length - 1] ?? 0) * 10) / 10,
    resetMs: Math.round((soak.titleMs + soak.startMs) * 100) / 100,
    geometries: world.renderer.info.memory.geometries,
    textures: world.renderer.info.memory.textures,
    programs: world.renderer.info.programs?.length ?? 0,
    sceneObjects: objects,
  });
}

/** On the title: log the run that just finished (after its full reset), then start the next. */
function soakNext() {
  if (soak.done > 0) soakRecord();
  if (soak.done >= SOAK) {
    soak.closed = true;
    return;
  }
  const t = performance.now();
  startRun(true);
  soak.startMs = performance.now() - t;
  soak.done++;
  soak.frames = [];
  soak.lastReal = 0;
  watch.runStart = performance.now();
  // The gap that holds the forced gc() above is the soak's own doing, as in the frame list.
  watch.skip = true;
}

function soakFrame(real: number, session: Session) {
  if (soak.lastReal) soak.frames.push(real - soak.lastReal);
  soak.lastReal = real;
  soak.score = session.stats.score;
}
(window as unknown as { __soak: typeof soak }).__soak = soak;

/*
 * Spike log (docs/soak-spikes.md): every frame over SPIKE_MS in any mode, with what the page was
 * doing, so the next soak can tell a GC pause, a shader compile, the board and the host apart.
 * Only called, and the observers and heartbeat only exist, with ?soak.
 */
const watch = { prevStart: 0, prevWork: 0, heap: 0, programs: 0, runStart: 0, skip: false, pending: null as Spike | null };
const heapNow = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
const toMB = (b: number) => (b ? round1(b / 2 ** 20) : null);

function soakPhase(): string {
  if (mode.kind === "run" || mode.kind === "attract") {
    const p = mode.session.phase;
    return p.kind === "stage" ? `stage ${p.stage.n}${mode.session.current ? ", peek live" : ""}` : p.kind;
  }
  if (mode.kind === "end") return mode.saved ? "saved" : "score screen";
  return mode.kind;
}

/** At the top of frame(), before anything changes the mode: the state now is the state of the gap. */
function spikeWatchStart(realNow: number) {
  const heap = heapNow();
  const programs = world.renderer.info.programs?.length ?? 0;
  const gap = realNow - watch.prevStart;
  if (watch.prevStart && !watch.skip && !soak.closed && gap > SPIKE_MS) {
    const s: Spike = {
      run: soak.done,
      ms: round1(gap),
      start: watch.prevStart,
      end: realNow,
      at: Math.round(performance.timeOrigin + watch.prevStart),
      mode: mode.kind,
      phase: soakPhase(),
      sinceRunMs: Math.round(watch.prevStart - watch.runStart),
      prevWorkMs: round1(watch.prevWork),
      workMs: null,
      heapBeforeMB: toMB(watch.heap),
      heapAfterMB: toMB(heap),
      programsBefore: watch.programs,
      programsAfter: programs,
      evidence: [],
    };
    if (spikeLog.addSpike(s)) watch.pending = s;
  }
  watch.skip = false;
  watch.prevStart = realNow;
  watch.heap = heap;
  watch.programs = programs;
}

function spikeWatchEnd(realNow: number) {
  watch.prevWork = performance.now() - realNow;
  if (watch.pending) watch.pending.workMs = round1(watch.prevWork);
  watch.pending = null;
}

if (SOAK) {
  const types = PerformanceObserver.supportedEntryTypes ?? [];
  if (types.includes("long-animation-frame")) {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) spikeLog.addEvidence(loafEvidence(e as unknown as LoafLike));
    }).observe({ type: "long-animation-frame" });
  }
  if (types.includes("longtask")) {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) spikeLog.addEvidence({ kind: "longtask", start: round1(e.startTime), ms: round1(e.duration), name: e.name });
    }).observe({ type: "longtask" });
  }
  // A timer, not a deadline in the loop, on purpose: it keeps ticking when rAF stalls in the GPU
  // process, and stops only when this page's main thread is busy or the whole process is not running.
  let beat = performance.now();
  setInterval(() => {
    const t = performance.now();
    if (t - beat > 30) spikeLog.addEvidence({ kind: "timer", start: round1(beat), ms: round1(t - beat) });
    beat = t;
  }, 10);
}

// ---------- frame loop ----------
function frame() {
  const realNow = performance.now();
  if (SOAK) spikeWatchStart(realNow);
  const now = clock();
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  let guides = false;

  switch (mode.kind) {
    case "title":
      if (SOAK && !soak.closed) soakNext();
      else if (now - mode.since > ATTRACT_AFTER_MS) startAttract(now);
      break;
    case "attract": {
      const { session, bot } = mode;
      bot.update(now, session);
      drive(session, now, true, bot);
      if (mode.kind === "attract") {
        guides = stageGuides(mode.session);
        hud(mode.session);
      }
      break;
    }
    case "run": {
      const session = mode.session;
      if (mode.bot) mode.bot.update(now, session);
      drive(session, now, !!mode.bot, mode.bot);
      if (SOAK) soakFrame(realNow, session);
      guides = stageGuides(session);
      if (now - lastLive > 250 && mode.kind === "run") {
        lastLive = now;
        const st = session.phase.kind === "stage" ? session.phase.stage.n : 0;
        announce({ type: "live", score: session.stats.score, stage: st, streak: session.streak });
      }
      break;
    }
    case "end":
      if (!mode.saved && now - mode.since > END_IDLE_MS) void save(typed || "FAN");
      else if (mode.saved && now - mode.savedAt > AFTER_SAVE_MS) toTitle();
      break;
  }

  const playing = mode.kind === "attract" || mode.kind === "run";
  const aim = mode.kind === "attract" || (mode.kind === "run" && mode.bot) ? mode.bot!.pos : look;
  shown.x = aim.x;
  shown.y = aim.y;
  if (mode.kind === "run" && aimCount < AIM_MAX) {
    aimBuf[aimCount * 3] = now;
    aimBuf[aimCount * 3 + 1] = aim.x;
    aimBuf[aimCount * 3 + 2] = aim.y;
    aimCount++;
  }
  // In play the view turns and the crosshair stays centred; on menus it is the pointer.
  if (playing && !(touch && !(mode.kind === "attract" || (mode.kind === "run" && mode.bot)))) world.setAim(aim.x, aim.y, view.w, view.h);
  else world.setAim(null);
  ui.lock.hidden = mode.kind !== "title";
  if (mode.kind === "title") {
    const h = world.headInView(TITLE_ANCHOR, view.w, view.h);
    // The brackets are drawn for a 16 px head; scale them to the head on this screen.
    ui.lock.style.transform = `translate(${h.x}px, ${h.y}px) scale(${Math.min(3, Math.max(1, h.r / 16))})`;
  }
  ui.cross.style.transform = playing ? `translate(${view.w / 2}px, ${view.h / 2}px)` : `translate(${cursor.x}px, ${cursor.y}px)`;
  if (ui.cross.classList.contains("hot") && Math.random() < 0.08) ui.cross.classList.remove("hot");
  world.update(now, dt, guides);
  if (SOAK) spikeWatchEnd(realNow);
}

function stageGuides(s: Session) {
  return s.phase.kind === "stage" ? s.phase.stage.n === 1 : s.phase.kind === "countdown";
}

// Test hooks for the soak test and e2e: read-only views of what the game is doing.
declare global {
  interface Window {
    __hta: { mode: () => string; score: () => number; heap: () => number | null; peek: () => { x: number; y: number; live: boolean; left: number } | null; pick: (x: number, y: number) => string | null; lastShot: () => ShotLog | null; feel: () => typeof feelLog };
  }
}
window.__hta = {
  mode: () => mode.kind,
  score: () => (mode.kind === "run" || mode.kind === "attract" ? mode.session.stats.score : mode.kind === "end" ? mode.summary.score : 0),
  heap: () => ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null),
  peek: () => {
    if (mode.kind !== "run" || !mode.session.current) return null;
    const p = mode.session.current;
    const h = world.headOnScreen(p.anchor, view.w, view.h);
    const now = clock();
    return { ...h, live: now >= p.revealAt + 90 && now < p.hideAt, left: Math.round(p.hideAt - now) };
  },
  pick: (x, y) => world.pick(x, y, view.w, view.h)?.zone ?? null,
  lastShot: () => lastShot,
  feel: () => feelLog,
};

if (import.meta.env.DEV) (window as unknown as { __world: World }).__world = world;

void renderToday();
titlePeek();
world.renderer.setAnimationLoop(frame);
registerOffline();

