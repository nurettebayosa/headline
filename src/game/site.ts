/**
 * The site as plain data: where the player stands, where the cover is, and the six angles. The
 * renderer builds meshes from it; tests/site.test.ts checks every angle against it without a GPU.
 */

export interface Anchor {
  /** Where the cover's edge is, on the floor. */
  x: number;
  z: number;
  /** Feet height: 0 on the floor, more when the opponent stands on a box. */
  y: number;
  /** +1: they step out to the right of the edge; -1: to the left. Ignored when they rise. */
  dir: 1 | -1;
  /** side: steps out past an edge. rise: stands up from a crouch behind low cover, head and shoulders only. */
  move: "side" | "rise";
  label: string;
}

/** A box: size, then the centre of its footprint and the height of its base. */
export interface Block {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
  /** Cover stops a bullet and hides an opponent; clutter is only there for depth. */
  blocks: boolean;
  look: "wall" | "cover" | "top";
  note: string;
}

/** Eye height and position of the player. Fixed: aiming is the cursor, so anyone can play with a mouse. */
export const EYE = { x: 0, y: 1.62, z: 7.5 } as const;
export const HEAD_Y = 1.62;
export const HEAD_R = 0.15;
/** Half the shoulder width: the widest part of the figure. */
export const BODY_R = 0.31;
/** How far past the edge the opponent stands when out, and how far behind it while hidden. */
export const OUT = 0.42;
export const IN = 0.55;
/** How far a rising opponent's head sits below its standing height while crouched. */
export const DUCK = 0.62;

export const ANCHORS: readonly Anchor[] = [
  { x: -6.2, z: -10.5, y: 0, dir: 1, move: "side", label: "Left door" },
  { x: -3.4, z: -5.4, y: 0, dir: 1, move: "rise", label: "Close crate" },
  { x: 2.2, z: -12.5, y: 1.1, dir: -1, move: "side", label: "Back box" },
  { x: 4.6, z: -6.5, y: 0, dir: 1, move: "side", label: "Right pillar" },
  { x: 0.9, z: -8.6, y: 0, dir: 1, move: "side", label: "Site crate" },
  { x: -4.4, z: -14, y: 0, dir: 1, move: "side", label: "Long corner" },
];

const b = (w: number, h: number, d: number, x: number, y: number, z: number, look: Block["look"], note: string, blocks = true): Block => ({
  w, h, d, x, y, z, blocks, look, note,
});

export const BLOCKS: readonly Block[] = [
  // Walls: a back wall with a doorway, and side walls closing the site.
  b(9, 4.2, 0.6, -10.6, 0, -9.8, "wall", "left of left door"),
  b(5.6, 4.2, 0.6, -0.4, 0, -16.2, "wall", "back wall"),
  b(0.6, 4.2, 14, -7.2, 0, -16, "wall", "left long wall"),
  b(0.6, 4.2, 20, 8.2, 0, -8, "wall", "right wall"),
  b(10, 4.2, 0.6, 3.4, 0, -17.4, "wall", "far wall"),
  // Cover whose edges are the angles in ANCHORS.
  b(1.6, 1.25, 1.6, -3.4, 0, -4.2, "cover", "close crate: low, they crouch behind it and rise"),
  b(2.6, 1.1, 1.4, 2.3, 0, -12.5, "cover", "back box: a low step they stand on, sticking out left of the stack"),
  b(1.4, 1.85, 1.4, 2.9, 1.1, -12.55, "top", "back box, top of the stack: taller than a head on the step"),
  b(0.9, 4.2, 0.9, 4.15, 0, -6.5, "cover", "right pillar"),
  b(1.8, 1.9, 1.8, 0, 0, -8.6, "cover", "site crate"),
  b(1.2, 4.2, 4, -5.0, 0, -14, "cover", "long corner"),
  b(0.4, 4.2, 0.6, -6.7, 0, -9.8, "cover", "left door frame (opening right of it)"),
  // Low clutter for depth, not cover for any angle.
  b(0.8, 0.6, 0.8, -1.2, 0, -2.6, "top", "clutter", false),
  b(2.4, 0.5, 0.9, 5.6, 0, -2.2, "cover", "clutter", false),
];

/** Feet of the opponent at peek progress t: 0 hidden, 1 fully out. */
export function feetAt(a: Anchor, t: number) {
  if (a.move === "rise") return { x: a.x, y: a.y - DUCK * (1 - t), z: a.z };
  const hidden = a.x - a.dir * IN;
  const out = a.x + a.dir * OUT;
  return { x: hidden + (out - hidden) * t, y: a.y, z: a.z };
}
/** Where the opponent's head is when fully out on this angle. */
export const headSpot = (a: Anchor) => {
  const f = feetAt(a, 1);
  return { x: f.x, y: f.y + HEAD_Y, z: f.z };
};
