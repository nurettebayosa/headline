import { World } from "../game/world";
import { aimAt, caption, rateAt, type Clip } from "../core/highlight";
import type { Peek } from "../core/session";

/**
 * The big screen's replay of the latest player's best moment: the same 3D site, the same angle,
 * the crosshair following the player's own path, slow motion from the reveal to the shot. Loops
 * until the next player saves. Built on the first clip, then reused: one WebGL context for the day.
 */
export class Replay {
  private world: World | null = null;
  private clip: Clip | null = null;
  private t = 0;
  private hold = 0;
  private flashed = false;
  private loop = 0;
  private last = 0;
  private peek: Peek | null = null;
  private readonly base = 1_000_000;

  constructor(
    private readonly host: HTMLElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly cross: HTMLElement,
    private readonly cap: HTMLElement,
  ) {
    new ResizeObserver(() => this.fit()).observe(host);
  }

  play(c: Clip) {
    this.clip = c;
    this.host.style.aspectRatio = String(c.aspect);
    this.cap.textContent = caption(c);
    if (!this.world) {
      this.world = new World(this.canvas);
      this.world.renderer.setAnimationLoop((now) => this.frame(now));
    }
    this.fit();
    this.restart();
  }

  private fit() {
    if (!this.world) return;
    const r = this.host.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) this.world.resize(r.width, r.height);
  }

  private restart() {
    const c = this.clip!;
    this.t = 0;
    this.hold = 0;
    this.flashed = false;
    this.loop++;
    this.peek = { id: this.loop, stage: c.kind === "trade" ? 2 : 1, kind: c.kind, anchor: c.anchor, cueAt: this.base + c.cue, revealAt: this.base + c.reveal, hideAt: this.base + c.hide };
    this.world!.setPeek(this.peek);
  }

  private frame(now: number) {
    const c = this.clip;
    const w = this.world!;
    const real = this.last ? Math.min(50, now - this.last) : 16;
    this.last = now;
    if (!c || !this.peek) return;

    if (this.t >= c.end) {
      // Rest on the last frame for a moment, then go again.
      this.hold += real;
      if (this.hold > 1400) this.restart();
    } else {
      const rate = rateAt(c, this.t);
      this.t = Math.min(c.end, this.t + real * rate);
      if (!this.flashed && this.t >= c.hit) {
        this.flashed = true;
        this.peek.outcome = "hit";
        w.hitFlash();
        w.burst();
        this.cross.classList.add("hot");
      } else if (this.t < c.hit) this.cross.classList.remove("hot");
      this.host.classList.toggle("slow", rate < 1);
      // Push in on the angle from the first footstep to the reveal, ease back out after the shot.
      const inK = Math.min(1, Math.max(0, (this.t - (c.cue - 250)) / Math.max(200, c.reveal - c.cue + 250)));
      const outK = Math.min(1, Math.max(0, (this.t - (c.hit + 450)) / 450));
      w.setZoom(c.anchor, inK * (1 - outK * 0.6));
      w.update(this.base + this.t, (real * rate) / 1000, false); // update() also draws the frame
    }

    const r = this.host.getBoundingClientRect();
    const raw = aimAt(c, this.t);
    const a = w.mapAim(raw.x, raw.y, c.anchor);
    this.cross.style.transform = `translate(${a.x * r.width}px, ${a.y * r.height}px)`;
  }
}
