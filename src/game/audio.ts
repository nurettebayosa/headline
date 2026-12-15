/**
 * Every sound is synthesised with WebAudio: no samples, so nothing to license and nothing to load,
 * which keeps the game working offline. Footsteps are panned toward the angle that is about to be
 * peeked: listening for them is part of the skill being trained.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  muted = false;

  /** Browsers only allow audio after a user gesture: call from the first click. */
  unlock() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  private get ok() {
    return !!this.ctx && !this.muted && this.ctx.state === "running";
  }

  private burst(opts: { at?: number; dur: number; freq: number; q?: number; type?: BiquadFilterType; gain: number; pan?: number }) {
    const ctx = this.ctx!;
    const t = opts.at ?? ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = opts.type ?? "bandpass";
    f.frequency.value = opts.freq;
    f.Q.value = opts.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(opts.gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    const p = ctx.createStereoPanner();
    p.pan.value = opts.pan ?? 0;
    src.connect(f).connect(g).connect(p).connect(this.master);
    src.start(t, Math.random() * 0.5, opts.dur + 0.05);
  }

  private tone(opts: { at?: number; dur: number; from: number; to?: number; type?: OscillatorType; gain: number; pan?: number }) {
    const ctx = this.ctx!;
    const t = opts.at ?? ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = opts.type ?? "sine";
    o.frequency.setValueAtTime(opts.from, t);
    if (opts.to) o.frequency.exponentialRampToValueAtTime(opts.to, t + opts.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(opts.gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    const p = ctx.createStereoPanner();
    p.pan.value = opts.pan ?? 0;
    o.connect(g).connect(p).connect(this.master);
    o.start(t);
    o.stop(t + opts.dur + 0.05);
  }

  /** Two quick steps from the side of the angle, over `leadMs`. */
  steps(pan: number, leadMs: number) {
    if (!this.ok) return;
    const t = this.ctx!.currentTime;
    const gap = Math.min(0.17, leadMs / 1000 / 2.2);
    for (let i = 0; i < 2; i++) this.burst({ at: t + i * gap, dur: 0.07, freq: 420 + i * 60, q: 2.5, gain: 0.55, pan });
  }

  shot() {
    if (!this.ok) return;
    this.burst({ dur: 0.12, freq: 1800, q: 0.7, type: "highpass", gain: 0.5 });
    this.tone({ dur: 0.12, from: 140, to: 48, type: "triangle", gain: 0.6 });
  }

  hit(head: boolean, streak: number) {
    if (!this.ok) return;
    const lift = Math.min(streak, 12) * 30;
    if (head) {
      this.tone({ dur: 0.18, from: 1320 + lift, type: "sine", gain: 0.35 });
      this.tone({ at: this.ctx!.currentTime + 0.03, dur: 0.22, from: 1980 + lift, type: "sine", gain: 0.18 });
    } else {
      this.tone({ dur: 0.1, from: 880 + lift, type: "square", gain: 0.12 });
    }
  }

  miss() {
    if (!this.ok) return;
    this.burst({ dur: 0.08, freq: 3000, q: 4, gain: 0.08 });
  }

  escaped(pan: number) {
    if (!this.ok) return;
    this.tone({ dur: 0.25, from: 330, to: 180, type: "sawtooth", gain: 0.06, pan });
  }

  /** A teammate goes down: a dull hit, panned to them, so the trade has a call to action. */
  tagged() {
    if (!this.ok) return;
    this.tone({ dur: 0.2, from: 200, to: 90, type: "square", gain: 0.12, pan: 0.3 });
  }

  tick(last = false) {
    if (!this.ok) return;
    this.tone({ dur: last ? 0.35 : 0.09, from: last ? 1046 : 660, type: "sine", gain: 0.25 });
  }

  stage() {
    if (!this.ok) return;
    const t = this.ctx!.currentTime;
    [523, 659, 784].forEach((f, i) => this.tone({ at: t + i * 0.08, dur: 0.22, from: f, type: "triangle", gain: 0.2 }));
  }

  fanfare() {
    if (!this.ok) return;
    const t = this.ctx!.currentTime;
    [523, 659, 784, 1046].forEach((f, i) => this.tone({ at: t + i * 0.11, dur: 0.4, from: f, type: "triangle", gain: 0.22 }));
  }

  click() {
    if (!this.ok) return;
    this.tone({ dur: 0.05, from: 1200, type: "sine", gain: 0.08 });
  }
}
