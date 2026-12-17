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
  /**
   * The picture inside the host: the player's own aspect, scaled to cover the host and centred, like a
   * broadcast crops a feed. No letterbox bars; the recorded path is drawn in the same box, so it still
   * lines up, and the push-in keeps the action near the centre where the crop never reaches.
   */
  private box = { x: 0, y: 0, w: 0, h: 0 };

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
    if (!(r.width > 0 && r.height > 0)) return;
    const aspect = this.clip?.aspect ?? 16 / 9;
    const w = Math.max(r.width, r.height * aspect);
    const h = w / aspect;
    this.box = { x: (r.width - w) / 2, y: (r.height - h) / 2, w, h };
    Object.assign(this.canvas.style, { position: "absolute", left: `${this.box.x}px`, top: `${this.box.y}px`, width: `${w}px`, height: `${h}px` });
    this.world.resize(w, h);
    // A resize clears the canvas: draw again now, or a paused replay shows an empty frame.
    if (this.clip) this.world.update(this.base + this.t, 0, false);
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

    const b = this.box;
    const raw = aimAt(c, this.t);
    const a = w.mapAim(raw.x, raw.y, c.anchor);
    this.cross.style.transform = `translate(${b.x + a.x * b.w}px, ${b.y + a.y * b.h}px) scale(1.4)`;
  }
}
