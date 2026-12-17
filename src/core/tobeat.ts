/**
 * The score to beat: staff type a name and a score on the board's panel (a Cloud9 pro who played the
 * booth, or the house), and the title, the board and the result all point at it. Last edition's booth
 * game drew a crowd because fans could take on the pros; this is that moment, with no network.
 */
export interface ToBeat {
  /** Who set it, as shown: a pro's tag, "HOUSE". Letters, digits and spaces, 2 to 12 characters. */
  name: string;
  score: number;
}

export const TOBEAT_NAME_MAX = 12;
/** A perfect run scores under 80,000; anything far above that is a typo, not a target. */
export const TOBEAT_SCORE_MAX = 200_000;

/** A clean target, or null when the name or the score cannot be shown honestly. */
export function cleanToBeat(raw: { name?: unknown; score?: unknown } | null | undefined): ToBeat | null {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name ?? "")
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TOBEAT_NAME_MAX)
    .trim();
  const n = typeof raw.score === "number" ? raw.score : Number(String(raw.score ?? "").replace(/[\s,._]/g, ""));
  if (name.length < 2 || !Number.isFinite(n) || n < 1 || n > TOBEAT_SCORE_MAX) return null;
  return { name, score: Math.round(n) };
}

/** What the result screen says about the target, in one line. */
export function beatLine(score: number, t: ToBeat | null): { beat: boolean; text: string } | null {
  if (!t) return null;
  const fmt = (n: number) => n.toLocaleString("en-US");
  if (score > t.score) return { beat: true, text: `You beat ${t.name} by ${fmt(score - t.score)}.` };
  if (score === t.score) return { beat: false, text: `Dead level with ${t.name}. One more run?` };
  return { beat: false, text: `${fmt(t.score - score)} short of ${t.name}.` };
}

/**
 * The tier on the player card. Bands come from the bot players of known skill in tests/soak.test.ts,
 * 100 seeded runs (18 Dec 2026): casual p50 4,563 / p90 6,405; good p10 18,123 / p50 23,446;
 * perfect p10 87,075. So a casual player is a Rookie or just a Contender, a good one is a Pro, and
 * Headliner needs a run near the top. Fixed bands, so a card means the same thing at every event.
 */
export const TIERS = [
  { name: "Rookie", min: 0 },
  { name: "Contender", min: 5_000 },
  { name: "Pro", min: 20_000 },
  { name: "Headliner", min: 50_000 },
] as const;
export type TierName = (typeof TIERS)[number]["name"];

export function tierOf(score: number): { name: TierName; index: number; next: { name: TierName; min: number } | null } {
  let i = 0;
  for (let k = 0; k < TIERS.length; k++) if (score >= TIERS[k].min) i = k;
  const next = TIERS[i + 1] ?? null;
  return { name: TIERS[i].name, index: i, next: next ? { name: next.name, min: next.min } : null };
}
