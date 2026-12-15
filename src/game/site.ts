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
export const EYE = { x: 0, y: 1.62, z: 4.6 } as const;
export const HEAD_Y = 1.62;
export const HEAD_R = 0.15;
/** Half the shoulder width: the widest part of the figure. */
export const BODY_R = 0.31;
/** How far past the edge the opponent stands when out, and how far behind it while hidden. */
export const OUT = 0.42;
export const IN = 0.55;
/** How far a rising opponent's head sits below its standing height while crouched. */
export const DUCK = 0.62;

/**
 * Three mirrored pairs on the centre line, one per depth: near crates (they rise from a crouch),
 * mid pillars (they step out), and the stack at the back (they stand on its step, a head higher).
 * Mirrored on purpose: the view is balanced, and no side of the screen is the easy one.
 */
export const ANCHORS: readonly Anchor[] = [
  { x: -2.6, z: -5.4, y: 0, dir: 1, move: "rise", label: "Left crate" },
  { x: 2.6, z: -5.4, y: 0, dir: 1, move: "rise", label: "Right crate" },
  { x: -5.6, z: -9, y: 0, dir: -1, move: "side", label: "Left pillar" },
  { x: 5.6, z: -9, y: 0, dir: 1, move: "side", label: "Right pillar" },
  { x: -0.7, z: -12.5, y: 1.1, dir: -1, move: "side", label: "Stack left" },
  { x: 0.7, z: -12.5, y: 1.1, dir: 1, move: "side", label: "Stack right" },
];

const b = (w: number, h: number, d: number, x: number, y: number, z: number, look: Block["look"], note: string, blocks = true): Block => ({
  w, h, d, x, y, z, blocks, look, note,
});

export const BLOCKS: readonly Block[] = [
  // A back wall, and low parapets on both sides: past them is open sky.
  b(17, 3.2, 0.6, 0, 0, -17, "wall", "back wall"),
  b(0.5, 1.0, 17, -8.2, 0, -8.5, "wall", "left parapet"),
  b(0.5, 1.0, 17, 8.2, 0, -8.5, "wall", "right parapet"),
  // Cover whose edges are the angles in ANCHORS, mirrored left and right.
  b(1.6, 1.25, 1.6, -2.6, 0, -4.2, "cover", "left crate: low, they crouch behind it and rise"),
  b(1.6, 1.25, 1.6, 2.6, 0, -4.2, "cover", "right crate: low, they crouch behind it and rise"),
  b(0.9, 4.2, 0.9, -5.15, 0, -9, "cover", "left pillar"),
  b(0.9, 4.2, 0.9, 5.15, 0, -9, "cover", "right pillar"),
  b(4.4, 1.1, 1.4, 0, 0, -12.5, "cover", "the stack's step, wide enough to stand on either side"),
  b(1.4, 1.85, 1.4, 0, 1.1, -12.55, "top", "the stack's top: taller than a head on the step"),
  // Low clutter for depth, not cover for any angle.
  b(0.8, 0.6, 0.8, -6.2, 0, -2.4, "top", "clutter", false),
  b(0.8, 0.6, 0.8, 6.2, 0, -2.4, "top", "clutter", false),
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
