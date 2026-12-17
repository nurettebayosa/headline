/**
 * Booth storage: IndexedDB on the booth machine, and a BroadcastChannel so the leaderboard on a
 * second monitor (another window of the same browser) updates the moment a score is saved.
 * No server and no Wi-Fi: unplug the network and the booth keeps its scores.
 */
import type { Entry } from "../core/board";
import type { Clip } from "../core/highlight";
import { cleanToBeat, type ToBeat } from "../core/tobeat";

const DB = "headline";
const STORE = "entries";
const CHANNEL = "headline-board";

export type BoardMessage =
  | { type: "saved"; entry: Entry }
  | { type: "changed" }
  /** The run in progress, a few times a second, so the big screen shows it live. */
  | { type: "live"; score: number; stage: number; streak: number }
  | { type: "idle" }
  /** The best moment of the run just saved, for the big screen to replay. */
  | { type: "highlight"; clip: Clip }
  /** Staff renamed the event: every screen shows the new name at once. */
  | { type: "event"; name: string }
  /** Staff set or cleared the score to beat. */
  | { type: "tobeat"; target: ToBeat | null };

let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: "id" });
      s.createIndex("day", "day");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const r = run(t.objectStore(STORE));
        t.oncomplete = () => resolve(r ? r.result : undefined);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export const allEntries = async () => (await tx<Entry[]>("readonly", (s) => s.getAll())) ?? [];

const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);

export async function saveEntry(e: Entry) {
  await tx("readwrite", (s) => s.put(e));
  channel?.postMessage({ type: "saved", entry: e } satisfies BoardMessage);
}

export async function removeEntry(id: string) {
  await tx("readwrite", (s) => s.delete(id));
  channel?.postMessage({ type: "changed" } satisfies BoardMessage);
}

export async function clearDay(day: string) {
  const list = await allEntries();
  await tx("readwrite", (s) => {
    for (const e of list) if (e.day === day) s.delete(e.id);
  });
  channel?.postMessage({ type: "changed" } satisfies BoardMessage);
}

export function announce(msg: BoardMessage) {
  channel?.postMessage(msg);
}

export function listen(fn: (m: BoardMessage) => void) {
  channel?.addEventListener("message", (ev) => fn(ev.data as BoardMessage));
}

const EVENT_KEY = "headline-event";

/** The event name set on the staff panel, or "" when none is set. */
export function eventName(): string {
  try {
    return localStorage.getItem(EVENT_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setEventName(name: string) {
  try {
    if (name) localStorage.setItem(EVENT_KEY, name);
    else localStorage.removeItem(EVENT_KEY);
  } catch {
    /* storage blocked: the name still goes out live below */
  }
  channel?.postMessage({ type: "event", name } satisfies BoardMessage);
}

const TOBEAT_KEY = "headline-tobeat";

/** The score to beat set on the staff panel, or null. Anything stored that is not clean is ignored. */
export function toBeat(): ToBeat | null {
  try {
    const raw = localStorage.getItem(TOBEAT_KEY);
    return raw ? cleanToBeat(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function setToBeat(target: ToBeat | null) {
  const t = target ? cleanToBeat(target) : null;
  try {
    if (t) localStorage.setItem(TOBEAT_KEY, JSON.stringify(t));
    else localStorage.removeItem(TOBEAT_KEY);
  } catch {
    /* storage blocked: it still goes out live below */
  }
  channel?.postMessage({ type: "tobeat", target: t } satisfies BoardMessage);
}
