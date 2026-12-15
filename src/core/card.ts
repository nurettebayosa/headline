import type { Summary } from "./session";
import { cleanEvent } from "./event";

/**
 * The take-home skill card, carried whole in a link's #fragment: the booth needs no server and no
 * Wi-Fi, and a fragment never leaves the phone that opens it. Short on purpose, so the QR stays small.
 * Format, version 1: 1.NAME.score.reaction.preAim.head.tradesWon.trades.accuracy.streak.peeks.hits.rank.players.day
 * with numbers in base 36, rates in whole percent, and "-" for no reaction time; an optional last
 * part carries the event's name, percent-encoded.
 */
export interface Card {
  name: string;
  score: number;
  reactionMs: number | null;
  preAim: number;
  head: number;
  tradesWon: number;
  trades: number;
  accuracy: number;
  streak: number;
  peeks: number;
  hits: number;
  rank: number;
  players: number;
  /** YYYY-MM-DD, the booth's local day. */
  day: string;
  /** The event's name from the staff panel, "" when none was set. */
  event: string;
}

export const CARD_URL = "https://headline-booth.vercel.app/card";

const b36 = (n: number) => Math.max(0, Math.round(n)).toString(36);
const pct = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100);

export function cardOf(s: Summary, name: string, rank: number, players: number, day: string, event = ""): Card {
  return {
    name, score: s.score, reactionMs: s.medianReactionMs, preAim: pct(s.preAimRate), head: pct(s.headRate),
    tradesWon: s.tradesWon, trades: s.trades, accuracy: pct(s.accuracy), streak: s.bestStreak, peeks: s.peeks, hits: s.hits,
    rank, players, day, event: cleanEvent(event),
  };
}

/** The event, escaped, at most 96 characters so the whole link fits a version-10 QR code. */
function eventPart(event: string): string {
  const esc = (e: string) => encodeURIComponent(e).replaceAll(".", "%2E");
  let e = event;
  while (e && esc(e).length > 96) e = [...e].slice(0, -1).join("").trim();
  return esc(e);
}

export function encodeCard(c: Card): string {
  return [
    "1", c.name, b36(c.score), c.reactionMs === null ? "-" : b36(c.reactionMs), b36(c.preAim), b36(c.head),
    b36(c.tradesWon), b36(c.trades), b36(c.accuracy), b36(c.streak), b36(c.peeks), b36(c.hits), b36(c.rank), b36(c.players),
    c.day.replaceAll("-", ""),
    // "." separates the parts, so it is escaped too.
    ...(c.event ? [eventPart(c.event)] : []),
  ].join(".");
}

/** Null for anything that is not a well-formed card: the page then says so instead of showing junk. */
export function decodeCard(raw: string): Card | null {
  const p = raw.replace(/^#/, "").split(".");
  if ((p.length !== 15 && p.length !== 16) || p[0] !== "1" || !/^[A-Z0-9]{1,3}$/.test(p[1]) || !/^\d{8}$/.test(p[14])) return null;
  const nums = p.slice(2, 14);
  if (!nums.every((x, i) => (i === 1 && x === "-") || /^[0-9a-z]{1,8}$/.test(x))) return null;
  const n = (i: number) => parseInt(nums[i], 36);
  const c: Card = {
    name: p[1], score: n(0), reactionMs: nums[1] === "-" ? null : n(1), preAim: n(2), head: n(3),
    tradesWon: n(4), trades: n(5), accuracy: n(6), streak: n(7), peeks: n(8), hits: n(9), rank: n(10), players: n(11),
    day: `${p[14].slice(0, 4)}-${p[14].slice(4, 6)}-${p[14].slice(6)}`,
    event: "",
  };
  if (p.length === 16) {
    try {
      c.event = cleanEvent(decodeURIComponent(p[15]));
    } catch {
      return null;
    }
    if (!c.event) return null;
  }
  if ([c.preAim, c.head, c.accuracy].some((v) => v > 100) || c.tradesWon > c.trades || c.hits > c.peeks || c.rank < 1 || c.rank > c.players) return null;
  return c;
}

export const cardLink = (c: Card) => `${CARD_URL}#${encodeCard(c)}`;

/** The coaching line needs a summary; the card holds everything it reads. */
export function summaryOf(c: Card): Summary {
  return {
    score: c.score, accuracy: c.accuracy / 100, medianReactionMs: c.reactionMs, preAimRate: c.preAim / 100, headRate: c.head / 100,
    hits: c.hits, peeks: c.peeks, tradesWon: c.tradesWon, trades: c.trades, fastestTradeMs: null, bestStreak: c.streak,
  };
}
