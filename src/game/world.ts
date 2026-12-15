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
};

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
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.9, 6, 12), mat);
    body.position.y = 0.9;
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
    bodyShell.scale.setScalar(1.09);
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
