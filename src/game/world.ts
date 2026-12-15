/**
 * The site: an original low-poly bombsite with cover, six angles to hold, one opponent and one
 * teammate. Built once and reused for every player, so nothing is allocated between runs.
 */
import * as THREE from "three";
import type { Peek } from "../core/session";
import { ANCHORS, BLOCKS, EYE as SITE_EYE, HEAD_R, HEAD_Y, feetAt, headSpot, type Anchor, type Block } from "./site";

export { ANCHORS };


const PALETTE = {
  bg: 0x16263d,
  fog: 0x16263d,
  floor: 0x3a4a60,
  floorLine: 0x4f6a8e,
  wall: 0x52647d,
  cover: 0x7d8ea6,
  coverTop: 0xa9b8cc,
  trim: 0x00aeef,
  enemy: 0xff5a4e,
  enemyVisor: 0xfff1d6,
  ally: 0x00aeef,
  allyVisor: 0xe8f7ff,
  spark: 0xffd166,
};

const SPARKS = 24;

const EYE = new THREE.Vector3(SITE_EYE.x, SITE_EYE.y, SITE_EYE.z);

type Figure = {
  root: THREE.Group;
  head: THREE.Mesh;
  body: THREE.Mesh;
};

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private readonly raycaster = new THREE.Raycaster();
  private readonly cover: THREE.Object3D[] = [];
  private readonly enemy: Figure;
  private readonly ally: Figure;
  private readonly guides: THREE.Mesh[] = [];
  private readonly tagRing: THREE.Mesh;
  private readonly muzzle: THREE.PointLight;
  private peek: Peek | null = null;
  private allyDownAt = -1;
  private kick = 0;
  private readonly baseLook = new THREE.Vector3(0, 1.35, -8);
  private readonly tmp = new THREE.Vector3();
  private readonly ndc = new THREE.Vector2();
  /** Replay camera: 0 = the player's own view, 1 = pushed in on the angle being replayed. */
  private zoom = 0;
  private zoomAnchor = -1;
  private baseFov = 46;
  /** The player's view, kept apart from the camera so replay paths map through the original projection. */
  private readonly gameCam = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 80);
  private readonly look = new THREE.Vector3();
  /** The sky: a dusk dome and a low cloud deck drifting over the walls. Built once. */
  private readonly clouds: THREE.Mesh[] = [];
  /** Hit sparks: one preallocated burst, reused for every hit. */
  private readonly sparks: THREE.Points;
  private readonly sparkVel = new Float32Array(SPARKS * 3);
  private sparkAge = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.background = new THREE.Color(PALETTE.bg);
    this.scene.fog = new THREE.Fog(PALETTE.fog, 22, 48);

    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 80);
    this.camera.position.copy(EYE);
    this.camera.lookAt(this.baseLook);

    this.lights();
    this.buildSky();
    this.buildSite();
    this.enemy = this.figure(PALETTE.enemy, PALETTE.enemyVisor);
    this.ally = this.figure(PALETTE.ally, PALETTE.allyVisor);
    this.enemy.root.visible = false;
    this.ally.root.visible = false;

    // Faint rings at head height on every angle: in stage 1 they teach where to hold the crosshair.
    const ringGeo = new THREE.RingGeometry(0.2, 0.235, 40);
    for (const a of ANCHORS) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: PALETTE.trim, transparent: true, opacity: 0, depthWrite: false, fog: false }),
      );
      m.position.copy(this.headSpot(a));
      m.lookAt(EYE);
      this.scene.add(m);
      this.guides.push(m);
    }
    this.tagRing = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.42, 48),
      new THREE.MeshBasicMaterial({ color: PALETTE.enemy, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.tagRing.rotation.x = -Math.PI / 2;
    this.scene.add(this.tagRing);

    this.muzzle = new THREE.PointLight(0xffd59e, 0, 6, 2);
    this.muzzle.position.set(0.35, 1.3, 6.6);
    this.scene.add(this.muzzle);

    // Round, glowing sparks: a soft disc painted once and blended additively.
    const dot = document.createElement("canvas");
    dot.width = dot.height = 32;
    const dg = dot.getContext("2d")!;
    const rg = dg.createRadialGradient(16, 16, 0, 16, 16, 16);
    rg.addColorStop(0, "rgba(255,255,255,1)");
    rg.addColorStop(0.35, "rgba(255,230,160,0.9)");
    rg.addColorStop(1, "rgba(255,200,90,0)");
    dg.fillStyle = rg;
    dg.fillRect(0, 0, 32, 32);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    this.sparks = new THREE.Points(
      sg,
      new THREE.PointsMaterial({ map: new THREE.CanvasTexture(dot), color: PALETTE.spark, size: 0.22, transparent: true, opacity: 1, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }),
    );
    this.sparks.frustumCulled = false;
    this.sparks.visible = false;
    this.scene.add(this.sparks);
  }

  private lights() {
    this.scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x2a3446, 2.0));
    const key = new THREE.DirectionalLight(0xfff2e0, 3.2);
    key.position.set(-6, 12, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const c = key.shadow.camera;
    c.left = -12;
    c.right = 12;
    c.top = 12;
    c.bottom = -12;
    c.near = 1;
    c.far = 40;
    key.shadow.bias = -0.0004;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x6fd3ff, 1.4);
    rim.position.set(6, 4, -16);
    this.scene.add(rim);
  }

  private box(w: number, h: number, d: number, x: number, y: number, z: number, color = PALETTE.cover, blocks = true) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05 });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y + h / 2, z);
    m.castShadow = true;
    m.receiveShadow = true;
    this.scene.add(m);
    if (blocks) this.cover.push(m);
    // A thin lit edge along the top: reads as a crate and helps judge depth from far away.
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: PALETTE.coverTop, transparent: true, opacity: 0.55 }),
    );
    edge.position.copy(m.position);
    this.scene.add(edge);
    return m;
  }

  private buildSite() {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.MeshStandardMaterial({ color: PALETTE.floor, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    const grid = new THREE.GridHelper(60, 30, PALETTE.floorLine, PALETTE.floorLine);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.35;
    grid.position.y = 0.002;
    this.scene.add(grid);

    const color: Record<Block["look"], number> = { wall: PALETTE.wall, cover: PALETTE.cover, top: PALETTE.coverTop };
    for (const b of BLOCKS) this.box(b.w, b.h, b.d, b.x, b.y, b.z, color[b.look], b.blocks);

    // Site marking on the floor: an original glyph, not any game's.
    const mark = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.25, 6),
      new THREE.MeshBasicMaterial({ color: PALETTE.trim, transparent: true, opacity: 0.45 }),
    );
    mark.rotation.x = -Math.PI / 2;
    mark.position.set(-1.6, 0.01, -10.6);
    this.scene.add(mark);
  }

  private figure(color: number, visor: number): Figure {
    const root = new THREE.Group();
    // A dark back-face shell around the figure: a cheap outline that keeps it readable on any cover.
    const shellMat = new THREE.MeshBasicMaterial({ color: 0x050a12, side: THREE.BackSide });
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.55 });
    // One turned profile from the feet to the neck: narrow at the hips, broad at the chest, rounded
    // shoulders. A silhouette that reads as a person at 20 m, and still one mesh to pick.
    const profile = [
      [0, 0.12], [0.15, 0.14], [0.19, 0.3], [0.18, 0.62], [0.2, 0.8], [0.27, 1.05], [0.31, 1.24], [0.29, 1.33], [0.2, 1.41], [0.08, 1.45], [0, 1.46],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 20), mat);
    body.position.y = 0;
    body.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(HEAD_R, 20, 14), mat);
    head.position.y = HEAD_Y - 0.02;
    head.castShadow = true;
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.05, 0.08),
      new THREE.MeshBasicMaterial({ color: visor }),
    );
    band.position.set(0, HEAD_Y, 0.12);
    const bodyShell = new THREE.Mesh(body.geometry, shellMat);
    bodyShell.position.copy(body.position);
    bodyShell.scale.set(1.1, 1.02, 1.1);
    const headShell = new THREE.Mesh(head.geometry, shellMat);
    headShell.position.copy(head.position);
    headShell.scale.setScalar(1.14);
    root.add(body, head, band, bodyShell, headShell);
    this.scene.add(root);
    return { root, head, body };
  }

  headSpot(a: Anchor) {
    const h = headSpot(a);
    return new THREE.Vector3(h.x, h.y, h.z);
  }

  /** Where the head of the opponent on this angle shows on screen, in CSS pixels. */
  headOnScreen(anchorIndex: number, w: number, h: number) {
    this.tmp.copy(this.headSpot(ANCHORS[anchorIndex])).project(this.camera);
    return { x: (this.tmp.x * 0.5 + 0.5) * w, y: (-this.tmp.y * 0.5 + 0.5) * h };
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Keep the whole site in view on narrow screens by widening the vertical field of view.
    this.baseFov = w / h < 1.5 ? 56 : 46;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.gameCam.aspect = w / h;
    this.gameCam.fov = this.baseFov;
    this.gameCam.position.copy(EYE);
    this.gameCam.lookAt(this.baseLook);
    this.gameCam.updateProjectionMatrix();
    this.gameCam.updateMatrixWorld();
  }

  /** Replays only: push the camera in on an angle, `amount` 0..1. The player's game never calls this. */
  setZoom(anchor: number, amount: number) {
    this.zoomAnchor = anchor;
    this.zoom = THREE.MathUtils.clamp(amount, 0, 1);
  }

  /**
   * Where a crosshair at (nx, ny) on the player's screen lands on the replay screen, both 0..1.
   * The aim ray from the player's view is cut at the depth of the replayed angle, then drawn with
   * the replay camera, so a zoomed replay still shows the crosshair exactly where it was.
   */
  mapAim(nx: number, ny: number, anchor: number): { x: number; y: number } {
    if (this.zoom === 0) return { x: nx, y: ny };
    this.ndc.set(nx * 2 - 1, -(ny * 2 - 1));
    this.raycaster.setFromCamera(this.ndc, this.gameCam);
    const r = this.raycaster.ray;
    const z = ANCHORS[anchor].z;
    const k = Math.abs(r.direction.z) < 1e-6 ? 0 : (z - r.origin.z) / r.direction.z;
    this.tmp.copy(r.direction).multiplyScalar(Math.max(0, k)).add(r.origin).project(this.camera);
    return { x: this.tmp.x * 0.5 + 0.5, y: -this.tmp.y * 0.5 + 0.5 };
  }

  setPeek(p: Peek | null) {
    this.peek = p;
    this.allyDownAt = -1;
    if (!p) {
      this.enemy.root.visible = false;
      this.ally.root.visible = false;
    }
  }

  /** The renderer side of a hit: the opponent drops and the muzzle flashes. */
  hitFlash() {
    this.kick = 1;
    this.muzzle.intensity = 18;
  }

  /** A short spark burst at the opponent's head: the hit reads even from the back of the queue. */
  burst() {
    const pos = this.sparks.geometry.getAttribute("position") as THREE.BufferAttribute;
    this.enemy.head.getWorldPosition(this.tmp);
    for (let i = 0; i < SPARKS; i++) {
      pos.setXYZ(i, this.tmp.x, this.tmp.y, this.tmp.z);
      const a = (i / SPARKS) * Math.PI * 2;
      const up = 0.6 + ((i * 7) % 5) * 0.35;
      const sp = 1.6 + ((i * 3) % 4) * 0.5;
      this.sparkVel[i * 3] = Math.cos(a) * sp;
      this.sparkVel[i * 3 + 1] = up * 1.6;
      this.sparkVel[i * 3 + 2] = Math.sin(a) * sp * 0.6 + 1.2;
    }
    pos.needsUpdate = true;
    this.sparkAge = 0;
    this.sparks.visible = true;
  }

  private buildSky() {
    // Dusk dome: deep navy overhead fading to the fog colour at the horizon, so far walls melt into it.
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(70, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { top: { value: new THREE.Color(0x1a3358) }, horizon: { value: new THREE.Color(0x5d7ea3) }, glow: { value: new THREE.Color(0xc98a6e) } },
        vertexShader: "varying vec3 vP; void main() { vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader:
          "uniform vec3 top; uniform vec3 horizon; uniform vec3 glow; varying vec3 vP;" +
          "void main() { float h = clamp(vP.y, 0.0, 1.0); vec3 c = mix(horizon, top, pow(h, 0.55));" +
          "c += glow * smoothstep(0.3, 0.0, h) * smoothstep(-0.1, -1.0, vP.z) * 0.35; gl_FragColor = vec4(c, 1.0); }",
      }),
    );
    dome.position.copy(EYE);
    this.scene.add(dome);

    // A low cloud deck, drawn like the rest of the site: flat-bottomed toon cumulus in two tones,
    // painted once on a canvas and laid on a few wide planes that drift slowly.
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 256;
    const g = c.getContext("2d")!;
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const base = 200;
    const puffs: [number, number, number][] = [];
    for (let x = 60; x < 964; x += 46 + rnd() * 40) {
      const r = 34 + rnd() * 52;
      puffs.push([x, base - r * (0.35 + rnd() * 0.45), r]);
    }
    const shape = (dy: number) => {
      g.beginPath();
      for (const [x, y, r] of puffs) {
        g.moveTo(x + r, y + dy);
        g.arc(x, y + dy, r, 0, Math.PI * 2);
      }
      g.fill();
    };
    g.save();
    g.beginPath();
    g.rect(0, 0, c.width, base);
    g.clip();
    g.fillStyle = "#8fa6c2"; // shaded underside
    shape(0);
    g.fillStyle = "#e9f1fa"; // lit tops
    shape(-14);
    g.restore();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const deck: [number, number, number, number, number][] = [
      // x, y, z, width, opacity
      [-16, 9.5, -46, 30, 0.9],
      [18, 11, -54, 36, 0.8],
      [-38, 12.5, -60, 40, 0.7],
    ];
    for (const [x, y, z, w, o] of deck) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, w * 0.25),
        new THREE.MeshBasicMaterial({ map: tex, color: 0xb9cde4, transparent: true, opacity: o, depthWrite: false, fog: false }),
      );
      m.position.set(x, y, z);
      m.renderOrder = -1;
      this.scene.add(m);
      this.clouds.push(m);
    }
  }

  /** What a click at (x, y) on the canvas meets first: the opponent's head, its body, cover, or nothing. */
  pick(x: number, y: number, w: number, h: number, now = performance.now()): { zone: "head" | "body" } | null {
    // Pose the opponent for the moment of the click, not the last frame drawn: on a slow booth PC a
    // frame can be 50 ms old, and a head that just appeared must still be where the player sees it.
    if (this.peek) this.poseEnemy(this.peek, now);
    if (!this.enemy.root.visible || !this.peek) return null;
    this.enemy.root.updateMatrixWorld(true);
    this.ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects([...this.cover, this.enemy.head, this.enemy.body], false);
    const first = hits[0];
    if (!first) return null;
    if (first.object === this.enemy.head) return { zone: "head" };
    if (first.object === this.enemy.body) return { zone: "body" };
    return null;
  }

  /** Where the opponent is at time `now`: hidden, sliding or rising out, fully out, or going back. */
  private poseEnemy(p: Peek, now: number) {
    if (p.outcome === "hit") return;
    const e = this.enemy.root;
    let t: number; // 0 hidden, 1 fully out
    if (now < p.revealAt) t = 0;
    else if (now < p.revealAt + 80) t = easeOut((now - p.revealAt) / 80);
    else if (now < p.hideAt - 110) t = 1;
    else if (now < p.hideAt) t = 1 - easeIn((now - (p.hideAt - 110)) / 110);
    else t = 0;
    e.visible = now >= p.revealAt && now < p.hideAt;
    const f = feetAt(ANCHORS[p.anchor], t);
    e.position.set(f.x, f.y, f.z);
    e.rotation.set(0, Math.atan2(EYE.x - e.position.x, EYE.z - e.position.z), 0);
  }

  /** Per frame: place the figures for the current peek at time `now`. */
  update(now: number, dt: number, stageGuides: boolean) {
    const p = this.peek;
    const e = this.enemy.root;
    const al = this.ally.root;
    if (p) {
      const a = ANCHORS[p.anchor];
      if (p.outcome !== "hit") this.poseEnemy(p, now);
      else {
        // Hit: tip over backwards, then vanish.
        e.rotation.x = Math.max(-Math.PI / 2, e.rotation.x - dt * 14);
        e.position.y = Math.max(a.y - 0.5, e.position.y - dt * 2.2);
        if (e.rotation.x <= -Math.PI / 2 + 0.01) e.visible = false;
      }

      // Trade: the teammate runs in during the cue and is tagged at the reveal.
      if (p.kind === "trade") {
        const start = ALLY_FROM;
        const end = ALLY_TO;
        al.visible = true;
        const k = THREE.MathUtils.clamp((now - p.cueAt) / Math.max(1, p.revealAt - p.cueAt), 0, 1);
        if (now < p.revealAt) {
          al.position.lerpVectors(start, end, k);
          al.rotation.set(0, Math.atan2(end.x - start.x, end.z - start.z), 0);
          al.position.y = Math.abs(Math.sin(now / 70)) * 0.05;
        } else {
          if (this.allyDownAt < 0) this.allyDownAt = now;
          const d = Math.min(1, (now - this.allyDownAt) / 220);
          al.rotation.x = -d * (Math.PI / 2.2);
          al.position.copy(end);
          const ring = this.tagRing.material as THREE.MeshBasicMaterial;
          this.tagRing.position.set(end.x, 0.02, end.z);
          ring.opacity = Math.max(0, 0.9 - (now - this.allyDownAt) / 900);
          this.tagRing.scale.setScalar(1 + (now - this.allyDownAt) / 600);
        }
      } else {
        al.visible = false;
      }
    } else {
      e.visible = false;
      al.visible = false;
    }

    for (const g of this.guides) {
      const m = g.material as THREE.MeshBasicMaterial;
      const target = stageGuides ? 0.42 : 0;
      m.opacity += (target - m.opacity) * Math.min(1, dt * 4);
    }
    if (this.tagRing.material instanceof THREE.MeshBasicMaterial && (!p || p.kind !== "trade")) this.tagRing.material.opacity = 0;

    // Sparks fly and fade; clouds drift and wrap.
    if (this.sparks.visible) {
      this.sparkAge += dt;
      const pos = this.sparks.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < SPARKS; i++) {
        this.sparkVel[i * 3 + 1] -= 9.8 * dt;
        pos.setXYZ(i, pos.getX(i) + this.sparkVel[i * 3] * dt, pos.getY(i) + this.sparkVel[i * 3 + 1] * dt, pos.getZ(i) + this.sparkVel[i * 3 + 2] * dt);
      }
      pos.needsUpdate = true;
      (this.sparks.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - this.sparkAge / 0.4);
      if (this.sparkAge > 0.4) this.sparks.visible = false;
    }
    for (const c of this.clouds) {
      c.position.x += dt * 0.35;
      if (c.position.x > 80) c.position.x = -80; // wraps well outside the view at that depth
    }

    // Recoil kick and muzzle light decay.
    this.kick = Math.max(0, this.kick - dt * 9);
    this.muzzle.intensity = Math.max(0, this.muzzle.intensity - dt * 160);
    this.camera.position.set(EYE.x, EYE.y + this.kick * 0.015, EYE.z + this.kick * 0.03);
    this.look.copy(this.baseLook);
    if (this.zoom > 0 && this.zoomAnchor >= 0) {
      const e = this.zoom * this.zoom * (3 - 2 * this.zoom);
      this.look.lerp(this.headSpot(ANCHORS[this.zoomAnchor]), e * 0.9);
      const fov = this.baseFov + (19 - this.baseFov) * e;
      if (Math.abs(this.camera.fov - fov) > 0.01) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
    }
    this.camera.lookAt(this.look.x, this.look.y + this.kick * 0.04, this.look.z);

    this.renderer.render(this.scene, this.camera);
  }

  /** Pan for the footstep cue: where the angle is, left (-1) to right (+1). */
  panFor(anchorIndex: number) {
    return THREE.MathUtils.clamp(ANCHORS[anchorIndex].x / 6.5, -1, 1);
  }
}

/** The teammate in a trade runs from behind the player toward the site and is tagged there. */
const ALLY_FROM = new THREE.Vector3(3.5, 0, 1.5);
const ALLY_TO = new THREE.Vector3(1.2, 0, -2.2);

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const easeIn = (t: number) => t * t;
