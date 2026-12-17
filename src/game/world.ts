/**
 * The site: an original low-poly bombsite with cover, six angles to hold, one opponent and one
 * teammate. Built once and reused for every player, so nothing is allocated between runs.
 */
import * as THREE from "three";
import type { Peek } from "../core/session";
import { ANCHORS, BLOCKS, EYE as SITE_EYE, HEAD_R, HEAD_Y, feetAt, headSpot, type Anchor, type Block } from "./site";

export { ANCHORS };


const PALETTE = {
  // Golden hour above the clouds: warm sun, cool shade, and only the figures saturated.
  bg: 0xf0c9a4,
  fog: 0xe9c7a8,
  roof: 0xa89d93,
  wall: 0x7d8da3,
  wallBand: 0x3fb8f0,
  crate: 0x9a7650,
  pillar: 0xb9b1a7,
  stack: 0x5e7894,
  stackTop: 0x7f98b3,
  ink: 0x1b2434,
  trim: 0x3fb8f0,
  enemy: 0xff5a4e,
  enemyVisor: 0xfff1d6,
  ally: 0x3fb8f0,
  allyVisor: 0xe8f7ff,
  spark: 0xffd166,
};

const SPARKS = 24;

/**
 * Cel shading: three flat bands (shade, mid, lit) instead of a smooth falloff. Shade is never grey:
 * the sky and bounce lights tint it cool mauve, so a crate in shadow is still a warm brown.
 */
const RAMP = (() => {
  const t = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 190, 190, 190, 255, 255, 255, 255, 255]), 3, 1);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
})();
type ToonOpts = THREE.MeshToonMaterialParameters & { roughness?: number; metalness?: number };
function toon({ roughness: _r, metalness: _m, ...p }: ToonOpts): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({ gradientMap: RAMP, ...p });
}
/** Degrees across the screen that always stay in view: the pillars' angles plus a margin. */
const FIT_H = 64;

const EYE = new THREE.Vector3(SITE_EYE.x, SITE_EYE.y, SITE_EYE.z);

type Figure = {
  root: THREE.Group;
  head: THREE.Mesh;
  body: THREE.Mesh;
  /** Arms and rifle: a click on them is a body shot, so the gear never eats a fair hit. */
  limbs: THREE.Mesh[];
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
  /** The shot that tags the teammate in a trade: from the shooter's head to the teammate, so the fall has a cause. */
  private readonly tracer: THREE.Mesh;
  private readonly tracerFrom = new THREE.Vector3();
  private readonly tracerTo = new THREE.Vector3();
  private readonly tracerDir = new THREE.Vector3();
  private readonly muzzle: THREE.PointLight;
  private peek: Peek | null = null;
  private allyDownAt = -1;
  private kick = 0;
  private readonly baseLook = new THREE.Vector3(0, 1.95, -8);
  private readonly tmp = new THREE.Vector3();
  private readonly ndc = new THREE.Vector2();
  /** Replay camera: 0 = the player's own view, 1 = pushed in on the angle being replayed. */
  private zoom = 0;
  private zoomAnchor = -1;
  private baseFov = 46;
  /** The player's view, kept apart from the camera so replay paths map through the original projection. */
  private readonly gameCam = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 400);
  private readonly look = new THREE.Vector3();
  /** Where the player is looking: a point on the aim ray. Null keeps the camera on the site's centre. */
  private aimPoint: THREE.Vector3 | null = null;
  /** The sky: a dusk dome and a low cloud deck drifting over the walls. Built once. */
  private readonly clouds: THREE.Mesh[] = [];
  /** Hit sparks: one preallocated burst, reused for every hit. */
  private readonly sparks: THREE.Points;
  private readonly sparkVel = new Float32Array(SPARKS * 3);
  private sparkAge = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // No filmic curve: flat toon colours should land on screen as picked.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.background = new THREE.Color(PALETTE.bg);
    this.scene.fog = new THREE.Fog(PALETTE.fog, 30, 110);

    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 400);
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
    this.tracer = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 1, 6, 1, true),
      // Drawn over cover: it is a cue, so a crate between the shooter and the teammate must not hide it.
      new THREE.MeshBasicMaterial({ color: PALETTE.enemy, transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }),
    );
    this.tracer.renderOrder = 10;
    this.scene.add(this.tracer);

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
    this.warmUp();
  }

  /**
   * Compile every shader before the first player, with everything that is normally hidden shown for one
   * frame: otherwise the opponent's, the teammate's and the sparks' programs (and their shadow passes)
   * compile the first time each appears, mid-run (18 Dec soak: a 58 ms frame in run 1, stage 1).
   */
  private warmUp() {
    const hidden = [this.enemy.root, this.ally.root, this.sparks];
    for (const o of hidden) o.visible = true;
    this.renderer.compile(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
    for (const o of hidden) o.visible = false;
  }

  private lights() {
    this.scene.add(new THREE.HemisphereLight(0xc9dcff, 0x8f6f9f, 1.25));
    // Low warm sun from the front left: lit faces toward the player, long shadows running back.
    const key = new THREE.DirectionalLight(0xffe4c2, 2.3);
    key.position.set(-9, 9, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const c = key.shadow.camera;
    c.left = -14;
    c.right = 14;
    c.top = 14;
    c.bottom = -14;
    c.near = 1;
    c.far = 50;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    this.scene.add(key);
    // Backlight: a thin bright rim on heads and edges, so a figure reads against any cover.
    const rim = new THREE.DirectionalLight(0xfff0dc, 0.9);
    rim.position.set(4, 6, -18);
    this.scene.add(rim);
  }

  private box(w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, blocks = true) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y + h / 2, z);
    m.castShadow = true;
    m.receiveShadow = true;
    this.scene.add(m);
    if (blocks) this.cover.push(m);
    // Ink outline: a slightly larger back-face box. Boxes are convex, so the shell has no gaps.
    const hull = new THREE.Mesh(geo, this.inkMat);
    hull.position.copy(m.position);
    hull.scale.set(1 + 0.06 / w, 1 + 0.06 / h, 1 + 0.06 / d);
    this.scene.add(hull);
    return m;
  }

  private readonly inkMat = new THREE.MeshBasicMaterial({ color: PALETTE.ink, side: THREE.BackSide });

  /** A small canvas texture, painted once. */
  private paint(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat: [number, number] = [1, 1]) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d")!);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
    t.anisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
    return t;
  }

  private buildSite() {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    // Roof: poured slabs two metres square, seams and a little weathering.
    const roofTex = this.paint(256, 256, (g) => {
      g.fillStyle = "#b39279";
      g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 900; i++) {
        g.fillStyle = `rgba(${rnd() < 0.5 ? "70,58,48" : "255,246,232"},${0.03 + rnd() * 0.05})`;
        g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 6, 2 + rnd() * 6);
      }
      // Seams 6 texels wide, split across the tile edge, so they stay a whole pixel at a distance.
      g.fillStyle = "rgba(60,50,44,0.42)";
      for (const [x, y, w, h] of [[0, 0, 256, 3], [0, 253, 256, 3], [0, 0, 3, 256], [253, 0, 3, 256]]) g.fillRect(x, y, w, h);
    }, [8.5, 12]);
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(17, 24), toon({ map: roofTex, color: 0xffffff, roughness: 0.95 }));
    roof.rotation.x = -Math.PI / 2;
    roof.position.set(0, 0, -5.3);
    roof.receiveShadow = true;
    this.scene.add(roof);
    // The roof's edge: a slab you can see the thickness of, then nothing but cloud below.
    // The slab's top sits 10 cm under the roof plane: level with it, the two fight for the same depth
    // and the roof flickers between them whenever the view turns.
    this.box(17.4, 0.9, 24.4, 0, -1.0, -5.3, toon({ color: 0x8a7f78, roughness: 0.9 }), false);

    const crateTex = this.paint(128, 128, (g) => {
      g.fillStyle = "#a9835a";
      g.fillRect(0, 0, 128, 128);
      for (let y = 0; y < 128; y += 21) {
        g.fillStyle = `rgba(80,50,26,${0.12 + rnd() * 0.1})`;
        g.fillRect(0, y, 128, 21);
        g.fillStyle = "rgba(60,36,18,0.75)";
        g.fillRect(0, y, 128, 2);
      }
      g.strokeStyle = "rgba(60,36,18,0.85)";
      g.lineWidth = 9;
      g.strokeRect(4, 4, 120, 120);
      g.lineWidth = 7;
      g.beginPath();
      g.moveTo(8, 8);
      g.lineTo(120, 120);
      g.stroke();
    });
    const concreteTex = this.paint(128, 128, (g) => {
      g.fillStyle = "#e6d3b8";
      g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 400; i++) {
        g.fillStyle = `rgba(90,80,70,${0.04 + rnd() * 0.06})`;
        g.fillRect(rnd() * 128, rnd() * 128, 1 + rnd() * 3, 1 + rnd() * 3);
      }
      g.fillStyle = "rgba(80,70,62,0.35)";
      for (let y = 30; y < 128; y += 32) g.fillRect(0, y, 128, 2);
    });
    const wallTex = this.paint(256, 64, (g) => {
      g.fillStyle = "#5b77a6";
      g.fillRect(0, 0, 256, 64);
      g.fillStyle = "#3fb8f0";
      g.fillRect(0, 40, 256, 7);
      g.fillStyle = "rgba(40,52,70,0.35)";
      for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 2, 64);
    });
    const mats: Record<string, THREE.Material> = {
      wall: toon({ map: wallTex, roughness: 0.9 }),
      parapet: toon({ color: 0x5b77a6, roughness: 0.9 }),
      crate: toon({ map: crateTex, roughness: 0.85 }),
      pillar: toon({ map: concreteTex, roughness: 0.92 }),
      stack: toon({ color: PALETTE.stack, roughness: 0.7, metalness: 0.15 }),
      stackTop: toon({ color: PALETTE.stackTop, roughness: 0.7, metalness: 0.15 }),
      clutter: toon({ color: 0x6d8199, roughness: 0.8 }),
    };
    wallTex.repeat.set(4, 1);
    const pick = (b: Block) =>
      b.look === "wall" ? (b.h > 2 ? mats.wall : mats.parapet)
      : !b.blocks ? mats.clutter
      : b.look === "top" ? mats.stackTop
      : /crate/.test(b.note) ? mats.crate
      : /pillar/.test(b.note) ? mats.pillar
      : mats.stack;
    for (const b of BLOCKS) this.box(b.w, b.h, b.d, b.x, b.y, b.z, pick(b), b.blocks);

    this.props(mats);
  }

  /** Rooftop furniture, mirrored like the site: none of it is cover, all of it says "a real roof". */
  private props(mats: Record<string, THREE.Material>) {
    const metal = toon({ color: 0xc9d2dc, roughness: 0.45, metalness: 0.6 });
    const dark = toon({ color: 0x2c3544, roughness: 0.6 });
    const add = (m: THREE.Mesh) => {
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
      return m;
    };
    for (const sx of [-1, 1]) {
      // Railings along the parapets.
      for (let z = -16.5; z <= 2.5; z += 2.4) add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.06), metal)).position.set(sx * 8.2, 1.27, z);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 19.2), metal)).position.set(sx * 8.2, 1.55, -7);
      // AC units by the parapets, fan on top.
      for (const z of [-6.8, -14.2]) {
        this.box(1.4, 0.9, 1.1, sx * 7.0, 0, z, mats.clutter, false);
        add(new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.05, 20), dark)).position.set(sx * 7.0, 0.93, z);
      }
      // Vent stacks.
      const vent = add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.1, 14), metal));
      vent.position.set(sx * 7.3, 0.55, -10.6);
      add(new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.22, 14), metal)).position.set(sx * 7.3, 1.2, -10.6);
      // Water tanks on stilts behind the back wall: the skyline's landmark.
      const tank = add(new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 2.1, 24), toon({ color: 0x9c6b4a, roughness: 0.8 })));
      tank.position.set(sx * 4.6, 4.6, -19.5);
      add(new THREE.Mesh(new THREE.ConeGeometry(1.35, 0.7, 24), dark)).position.set(sx * 4.6, 6.0, -19.5);
      for (const [lx, lz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) {
        add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.6, 0.12), dark)).position.set(sx * 4.6 + lx, 1.8, -19.5 + lz);
      }
    }
  }

  private figure(color: number, visor: number): Figure {
    const root = new THREE.Group();
    // A dark back-face shell around every part: a cheap outline that keeps it readable on any cover.
    const shellMat = new THREE.MeshBasicMaterial({ color: 0x050a12, side: THREE.BackSide });
    const mat = toon({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.55 });
    // Gear in a darker shade of the team colour: helmet, shoulder plates, gloves. Same hue, so the
    // figure still reads as one colour from the back of the queue.
    const gearColor = new THREE.Color(color).multiplyScalar(0.62).getHex();
    const gear = toon({ color: gearColor, emissive: gearColor, emissiveIntensity: 0.35 });
    const rifleMat = toon({ color: 0x232c3d });
    const outline = (m: THREE.Mesh, k: number) => {
      const sh = new THREE.Mesh(m.geometry, shellMat);
      sh.position.copy(m.position);
      sh.quaternion.copy(m.quaternion);
      sh.scale.copy(m.scale).multiplyScalar(k);
      root.add(sh);
    };
    // One turned profile from the feet to the neck: narrow at the hips, broad at the chest, rounded
    // shoulders. A silhouette that reads as a person at 20 m, and still one mesh to pick.
    // From the hips up; the legs are their own parts below.
    const profile = [
      [0, 0.6], [0.17, 0.62], [0.2, 0.8], [0.27, 1.05], [0.31, 1.24], [0.29, 1.33], [0.2, 1.41], [0.08, 1.45], [0, 1.46],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 20), mat);
    body.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(HEAD_R, 20, 14), mat);
    head.position.y = HEAD_Y - 0.02;
    head.castShadow = true;
    // The helmet is a hair larger than the head and never picked: the head sphere stays the target.
    const helmetColor = new THREE.Color(0x2a3346).lerp(new THREE.Color(color), 0.12).getHex();
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(HEAD_R * 1.05, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), toon({ color: helmetColor }));
    helmet.position.copy(head.position);
    helmet.castShadow = true;
    // A wide visor that glows: the one bright mark on the head, where the crosshair belongs.
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.065, 0.07), new THREE.MeshBasicMaterial({ color: visor }));
    band.position.set(0, HEAD_Y, 0.118);
    root.add(body, head, helmet, band);
    outline(body, 1.06);
    outline(head, 1.14);

    const limbs: THREE.Mesh[] = [];
    const part = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, pick = false) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = true;
      root.add(mesh);
      outline(mesh, 1.18);
      if (pick) limbs.push(mesh);
      return mesh;
    };
    // Legs and boots.
    for (const sx of [-1, 1]) {
      const hip = new THREE.Vector3(sx * 0.1, 0.68, 0);
      const ankle = new THREE.Vector3(sx * 0.12, 0.1, 0.02);
      const len = hip.distanceTo(ankle);
      const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, ankle.clone().sub(hip).normalize()));
      part(new THREE.CylinderGeometry(0.09, 0.075, len, 10), gear, (hip.x + ankle.x) / 2, (hip.y + ankle.y) / 2, (hip.z + ankle.z) / 2, e.x, e.y, e.z, true);
      part(new THREE.BoxGeometry(0.12, 0.09, 0.22), rifleMat, sx * 0.12, 0.045, 0.05, 0, 0, 0, true);
    }
    // A belt over the join of body and legs.
    part(new THREE.CylinderGeometry(0.2, 0.18, 0.09, 16), rifleMat, 0, 0.65, 0, 0, 0, 0, true);
    // Shoulder plates.
    for (const sx of [-1, 1]) part(new THREE.BoxGeometry(0.15, 0.08, 0.22), gear, sx * 0.27, 1.3, 0, 0, 0, sx * -0.25);
    // The rifle at port arms, diagonal across the chest: the one silhouette that says "soldier"
    // from the back of the queue, and it stays below the head and inside the shoulders.
    const tilt = 0.55;
    const dir = new THREE.Vector3(Math.cos(tilt), Math.sin(tilt), 0);
    const perp = new THREE.Vector3(-Math.sin(tilt), Math.cos(tilt), 0);
    const mid = new THREE.Vector3(0, 1.12, 0.3);
    const at = (along: number, across = 0) => mid.clone().addScaledVector(dir, along).addScaledVector(perp, across);
    part(new THREE.BoxGeometry(0.5, 0.075, 0.07), rifleMat, mid.x, mid.y, mid.z, 0, 0, tilt, true);
    const muzzle = at(0.36);
    part(new THREE.CylinderGeometry(0.017, 0.017, 0.22, 8), rifleMat, muzzle.x, muzzle.y, muzzle.z, 0, 0, tilt - Math.PI / 2, true);
    const mag = at(0.02, -0.08);
    part(new THREE.BoxGeometry(0.05, 0.13, 0.06), rifleMat, mag.x, mag.y, mag.z, 0, 0, tilt, true);
    const stock = at(-0.3, -0.02);
    part(new THREE.BoxGeometry(0.14, 0.09, 0.06), rifleMat, stock.x, stock.y, stock.z, 0, 0, tilt, true);
    // Arms: shoulder to elbow to hand, each a cylinder laid between two points.
    const limb = (a: THREE.Vector3, b: THREE.Vector3, radius: number, m: THREE.Material) => {
      const len = a.distanceTo(b);
      // Rotation first, so the outline shell made inside part() gets the same one.
      const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, b.clone().sub(a).normalize()));
      return part(new THREE.CylinderGeometry(radius, radius * 0.9, len, 10), m, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, e.x, e.y, e.z, true);
    };
    const hands = [at(-0.12, -0.03), at(0.18, -0.03)];
    for (const [k, sx] of [[0, -1], [1, 1]] as const) {
      const shoulder = new THREE.Vector3(sx * 0.27, 1.28, 0.02);
      const elbow = new THREE.Vector3(sx * 0.31, 1.06, 0.16);
      limb(shoulder, elbow, 0.055, mat);
      limb(elbow, hands[k], 0.048, gear);
    }
    this.scene.add(root);
    return { root, head, body, limbs };
  }

  headSpot(a: Anchor) {
    const h = headSpot(a);
    return new THREE.Vector3(h.x, h.y, h.z);
  }

  /** Where the head of the opponent on this angle shows on screen, in CSS pixels. */
  headOnScreen(anchorIndex: number, w: number, h: number) {
    this.tmp.copy(this.headSpot(ANCHORS[anchorIndex])).project(this.gameCam);
    return { x: (this.tmp.x * 0.5 + 0.5) * w, y: (-this.tmp.y * 0.5 + 0.5) * h };
  }

  /** Where that head is on the screen as the player sees it now, with the view turned toward the aim. */
  headInView(anchorIndex: number, w: number, h: number) {
    this.tmp.copy(this.headSpot(ANCHORS[anchorIndex])).project(this.camera);
    const x = (this.tmp.x * 0.5 + 0.5) * w, y = (-this.tmp.y * 0.5 + 0.5) * h;
    // The head's radius on screen, from a point one head-radius above it.
    this.tmp.copy(this.headSpot(ANCHORS[anchorIndex])).setY(this.headSpot(ANCHORS[anchorIndex]).y + HEAD_R).project(this.camera);
    return { x, y, r: Math.abs(y - (-this.tmp.y * 0.5 + 0.5) * h) };
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Every angle must fit across the screen on any shape, portrait phones included: the vertical
    // field of view is whatever gives at least FIT_H degrees across, never less than 46.
    const across = THREE.MathUtils.degToRad(FIT_H) / 2;
    this.baseFov = Math.max(46, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(across) / (w / h))));
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.gameCam.aspect = w / h;
    this.gameCam.fov = this.baseFov;
    this.gameCam.position.copy(EYE);
    this.gameCam.lookAt(this.baseLook);
    this.gameCam.updateProjectionMatrix();
    this.gameCam.updateMatrixWorld();
  }

  /**
   * Turn the view toward an aim point given in the fixed reference view's pixels. The camera turns
   * about the eye, so the ray through the screen centre is exactly the ray through (x, y) in the
   * reference view: the crosshair stays centred, and picking, pre-aim and replays all keep working
   * in one coordinate space. Pass null to look at the site's centre.
   */
  setAim(x: number, y: number, w: number, h: number): void;
  setAim(off: null): void;
  setAim(x: number | null, y = 0, w = 1, h = 1) {
    if (x === null) {
      this.aimPoint = null;
      return;
    }
    this.ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.gameCam);
    this.aimPoint ??= new THREE.Vector3();
    this.aimPoint.copy(this.raycaster.ray.direction).multiplyScalar(12).add(this.raycaster.ray.origin);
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
    // Golden-hour dome: deep blue overhead, peach at the horizon, a warm glow round a low sun on the left.
    const sunDir = new THREE.Vector3(-0.55, 0.12, -0.83).normalize();
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(300, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          top: { value: new THREE.Color(0x2f62ad) },
          mid: { value: new THREE.Color(0x8fb3db) },
          horizon: { value: new THREE.Color(0xffc896) },
          sun: { value: new THREE.Color(0xfff1c9) },
          sunDir: { value: sunDir },
        },
        vertexShader: "varying vec3 vP; void main() { vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader:
          "uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 sun; uniform vec3 sunDir; varying vec3 vP;" +
          "void main() { float h = clamp(vP.y, -0.2, 1.0);" +
          " vec3 c = mix(horizon, mid, smoothstep(0.0, 0.28, h)); c = mix(c, top, smoothstep(0.25, 0.9, h));" +
          " float d = max(dot(vP, sunDir), 0.0);" +
          " c += sun * (pow(d, 8.0) * 0.22 + pow(d, 90.0) * 0.4);" +
          " c = mix(c, sun, smoothstep(0.9975, 0.9985, d));" +
          " gl_FragColor = vec4(c, 1.0); }",
      }),
    );
    dome.position.copy(EYE);
    this.scene.add(dome);

    // Toon cumulus, flat-bottomed, two tones: warm lit tops, lilac shade. Painted once.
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
    g.fillStyle = "#c9a9c4";
    shape(0);
    g.fillStyle = "#fff1de";
    shape(-16);
    g.restore();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;

    // The sea of clouds below the roof: a flat warm floor to the horizon, banks of cumulus on it.
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ color: 0xf6dcc4, fog: true }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(0, -7, -60);
    this.scene.add(sea);

    // Tower tops standing out of the cloud sea, cool blue in the haze. Mirrored, like the site.
    const towerMat = toon({ color: 0x6f86ad, roughness: 0.9 });
    const towers: [number, number, number, number][] = [
      // x, z, width, top height
      [14, -42, 5, 9],
      [24, -58, 7, 16],
      [36, -46, 4, 6],
      [10, -70, 6, 21],
      [46, -72, 8, 12],
    ];
    for (const [x, z, w, top] of towers) {
      for (const sx of [-1, 1]) {
        const t = new THREE.Mesh(new THREE.BoxGeometry(w, top + 8, w), towerMat);
        t.position.set(sx * x, (top - 8) / 2 - 3, z);
        this.scene.add(t);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.4, 1.4, w * 0.4), towerMat);
        cap.position.set(sx * x, top - 3 + 0.7, z);
        this.scene.add(cap);
      }
    }

    // Cloud banks: low ones lying on the sea, a few higher ones drifting across the sky.
    const deck: [number, number, number, number, number][] = [
      // x, y, z, width, opacity
      [-30, -6, -40, 46, 1],
      [26, -6.5, -48, 52, 1],
      [0, -7, -70, 80, 1],
      [-16, 12, -60, 34, 0.85],
      [22, 15, -70, 40, 0.75],
    ];
    for (const [x, y, z, w, o] of deck) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, w * 0.25),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: o, depthWrite: false, fog: false }),
      );
      m.position.set(x, y + w * 0.125, z);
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
    this.raycaster.setFromCamera(this.ndc, this.gameCam);
    const hits = this.raycaster.intersectObjects([...this.cover, this.enemy.head, this.enemy.body, ...this.enemy.limbs], false);
    const first = hits[0];
    if (!first) return null;
    if (first.object === this.enemy.head) return { zone: "head" };
    if (first.object === this.enemy.body || this.enemy.limbs.includes(first.object as THREE.Mesh)) return { zone: "body" };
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
          // The shot itself: shooter's head to the teammate's chest, fading fast.
          const from = this.tracerFrom.copy(this.headSpot(a));
          const to = this.tracerTo.set(end.x, 0.9, end.z);
          this.tracer.position.copy(from).add(to).multiplyScalar(0.5);
          this.tracer.scale.set(1, from.distanceTo(to), 1);
          this.tracer.quaternion.setFromUnitVectors(Y_AXIS, this.tracerDir.subVectors(to, from).normalize());
          (this.tracer.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.95 - (now - this.allyDownAt) / 850);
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
    if (!p || p.kind !== "trade" || now < p.revealAt) (this.tracer.material as THREE.MeshBasicMaterial).opacity = 0;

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
      if (c.position.x > 120) c.position.x = -120; // wraps well outside the view at that depth
    }

    // Recoil kick and muzzle light decay.
    this.kick = Math.max(0, this.kick - dt * 9);
    this.muzzle.intensity = Math.max(0, this.muzzle.intensity - dt * 160);
    this.camera.position.set(EYE.x, EYE.y + this.kick * 0.015, EYE.z + this.kick * 0.03);
    this.look.copy(this.aimPoint ?? this.baseLook);
    if (this.zoom > 0 && this.zoomAnchor >= 0) {
      const e = this.zoom * this.zoom * (3 - 2 * this.zoom);
      this.look.lerp(this.headSpot(ANCHORS[this.zoomAnchor]), e * 0.9);
      const fov = this.baseFov + (19 - this.baseFov) * e;
      if (Math.abs(this.camera.fov - fov) > 0.01) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
    } else if (Math.abs(this.camera.fov - this.baseFov) > 0.01) {
      // Zoom released (the title's push-in, a replay's kill-cam): back to the play view.
      this.camera.fov = this.baseFov;
      this.camera.updateProjectionMatrix();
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
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const ALLY_FROM = new THREE.Vector3(3.5, 0, 1.5);
const ALLY_TO = new THREE.Vector3(1.2, 0, -2.2);

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const easeIn = (t: number) => t * t;
