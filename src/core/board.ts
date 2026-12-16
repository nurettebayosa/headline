/**
 * The booth leaderboard, as pure functions. Storage (IndexedDB) and the live link to the
 * second screen (BroadcastChannel) live in src/board/store.ts; nothing here needs a network.
 */
export interface Entry {
  id: string;
  name: string;
  score: number;
  /** Local calendar day of the event, "2027-01-12". */
  day: string;
  at: number;
  medianReactionMs: number | null;
  preAimRate: number;
  accuracy: number;
  /** Per stage: opponents shown and hit. Missing on entries saved before 16 Dec 2026. */
  stagePeeks?: number[];
  stageHits?: number[];
}

export const NAME_LEN = 3;
export const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** Local day, not UTC: a booth in Los Angeles must not roll over to tomorrow at 4 pm. */
export function dayKey(t: number, tzOffsetMin = new Date(t).getTimezoneOffset()): string {
  const d = new Date(t - tzOffsetMin * 60_000);
  return d.toISOString().slice(0, 10);
}

/** Higher score first; on a tie the faster median reaction, then whoever got there first. */
export function compare(a: Entry, b: Entry): number {
  if (b.score !== a.score) return b.score - a.score;
  const ra = a.medianReactionMs ?? Infinity;
  const rb = b.medianReactionMs ?? Infinity;
  if (ra !== rb) return ra - rb;
  return a.at - b.at;
}

export function top(entries: readonly Entry[], n: number, day?: string): Entry[] {
  return entries.filter((e) => day === undefined || e.day === day).sort(compare).slice(0, n);
}

/** 1-based rank the entry would take among the day's entries (itself included or not). */
export function rankOf(entries: readonly Entry[], e: Entry): number {
  return entries.filter((x) => x.day === e.day && x.id !== e.id && compare(x, e) < 0).length + 1;
}

// Three letters is enough to spell most of what a booth does not want on a big screen.
// Kept short and in code on purpose: staff can still remove any name from the panel.
const BLOCKED = new Set(
  ["ASS", "FUK", "FUC", "FCK", "KKK", "NIG", "NGR", "SEX", "CUM", "DIK", "DIC", "COK", "TIT", "FAG", "WTF", "NAZ", "PUS", "SUK", "XXX", "KYS", "PNS", "VAG", "BCH", "SHT"].map(
    (s) => s.toUpperCase(),
  ),
);
// Identity words are not on the list: they are not insults, and blocking them would say they were.

export function cleanName(raw: string): string {
  const name = raw
    .toUpperCase()
    .split("")
    .filter((c) => ALPHABET.includes(c))
    .join("")
    .slice(0, NAME_LEN)
    .padEnd(NAME_LEN, "_");
  const letters = name.replace(/0/g, "O").replace(/1/g, "I").replace(/3/g, "E").replace(/4/g, "A").replace(/5/g, "S").replace(/7/g, "T");
  return BLOCKED.has(letters) ? "???" : name;
}

/** Names shared by many people: the walk-away default, a blocked name, or nothing typed. */
const SHARED_NAMES = new Set(["FAN", "???"]);
export function isPlayerName(name: string): boolean {
  return !SHARED_NAMES.has(name) && /[^_]/.test(name);
}

export function toCsv(entries: readonly Entry[]): string {
  // Per-stage hits and the player's run number that day make a playtest readable straight from the
  // export: did stage 1 suit newcomers, and did the second run beat the first?
  const head = "day,rank,name,score,median_reaction_ms,pre_aim_rate,accuracy,time,s1_hits,s1_peeks,s2_hits,s2_peeks,s3_hits,s3_peeks,run_of_name";
  const byDay = new Map<string, Entry[]>();
  for (const e of entries) byDay.set(e.day, [...(byDay.get(e.day) ?? []), e]);
  const rows: string[] = [];
  for (const [day, list] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    const runOf = new Map<string, number>();
    const seen = new Map<string, number>();
    for (const e of [...list].sort((a, b) => a.at - b.at)) {
      // FAN (walked away), ??? (blocked) and an empty name are many people, not one: no run number.
      if (!isPlayerName(e.name)) continue;
      const n = (seen.get(e.name) ?? 0) + 1;
      seen.set(e.name, n);
      runOf.set(e.id, n);
    }
    list.sort(compare).forEach((e, i) => {
      const stages = [0, 1, 2].flatMap((s) => [e.stageHits?.[s] ?? "", e.stagePeeks?.[s] ?? ""]);
      rows.push(
        [day, i + 1, e.name, e.score, e.medianReactionMs ?? "", e.preAimRate.toFixed(3), e.accuracy.toFixed(3), new Date(e.at).toISOString(), ...stages, runOf.get(e.id) ?? ""].join(","),
      );
    });
  }
  return [head, ...rows].join("\n") + "\n";
}
