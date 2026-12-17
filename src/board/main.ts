import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/800.css";
import "@fontsource/jetbrains-mono/500.css";
import "../style.css";
import "./board.css";
import { dayKey, top, toCsv, type Entry } from "../core/board";
import { allEntries, clearDay, eventName, listen, removeEntry, setEventName, setToBeat, toBeat } from "./store";
import { cleanToBeat } from "../core/tobeat";
import { cleanEvent } from "../core/event";
import { registerOffline } from "../sw-register";
import { isClip, type Clip } from "../core/highlight";
import { Replay } from "./replay";
import { DEMO_CLIP } from "./demo-clip";

/**
 * The second monitor. It reads the booth's IndexedDB and listens on a BroadcastChannel, so it
 * must be opened in the same browser profile as the game: no server, no Wi-Fi.
 */
const $ = (id: string) => document.getElementById(id)!;
const list = $("board-list");
const staff = $("staff") as HTMLDialogElement;
let entries: Entry[] = [];
let lastSavedId = "";
let liveUntil = 0;

const fmt = (n: number) => n.toLocaleString("en-US");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

async function refresh() {
  entries = await allEntries();
  const day = dayKey(Date.now());
  const date = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const ev = eventName();
  $("board-day").textContent = ev ? `${ev} · ${date}` : date;
  const best = top(entries, 10, day);
  const target = toBeat();
  // Always ten rows: the slots not yet taken say so, so the tower never sits half empty.
  const rows = best.map(
    (e, i) =>
      `<li class="${e.id === lastSavedId ? "new" : ""}${target && e.score > target.score ? " beat" : ""}"><span class="r">${i + 1}</span><span class="n">${esc(e.name)}</span>` +
      `<span class="m">${e.medianReactionMs ?? "–"} ms · ${Math.round(e.preAimRate * 100)}% pre-aimed</span><span class="s">${fmt(e.score)}</span>` +
      // Gap to the leader, the way a timing tower reads: the chase is the story, not the raw total.
      `<span class="g">${i === 0 ? "Leader" : `−${fmt(best[0].score - e.score)}`}</span></li>`,
  );
  for (let i = best.length; i < 10; i++) rows.push(`<li class="open"><span class="r">${i + 1}</span><span class="n">---</span><span class="m">${i === 0 ? "First run of the day takes it" : "Open"}</span></li>`);
  list.innerHTML = rows.join("");
  $("tobeat-row").hidden = !target;
  $("tb-name").textContent = target?.name ?? "";
  $("tb-score").textContent = target ? fmt(target.score) : "";
  const beaten = target ? best.filter((e) => e.score > target.score).length : 0;
  // The ticker: what a passer-by needs, in one line that keeps moving.
  const bits = [
    target ? `Beat ${esc(target.name)}: ${fmt(target.score)}` : best[0] ? `Beat ${esc(best[0].name)}: ${fmt(best[0].score)}` : "Be the first on the board",
    "90 seconds",
    "Hold the angle · hit the head · trade your teammate",
    target ? `${beaten} ${beaten === 1 ? "player has" : "players have"} beaten ${esc(target.name)} today` : `${best.length} ${best.length === 1 ? "player" : "players"} on the board today`,
    "Scan your card home: nothing is uploaded",
  ];
  const line = bits.map((b) => `<span>${b}</span>`).join("");
  $("ticker").innerHTML = line + line;
  const ever = top(entries, 1)[0];
  $("alltime").innerHTML = ever ? `<b>${esc(ever.name)}</b> ${fmt(ever.score)}` : "–";
  const latest = [...entries].sort((a, b) => b.at - a.at)[0];
  $("latest").innerHTML = latest ? `<b>${esc(latest.name)}</b> ${fmt(latest.score)}` : "–";
  renderStaff();
}

function renderStaff() {
  const day = dayKey(Date.now());
  $("staff-list").innerHTML = top(entries, 500, day)
    .map((e, i) => `<li><span>${i + 1}. ${esc(e.name)} · ${fmt(e.score)}</span><button class="btn ghost" data-id="${esc(e.id)}">Remove</button></li>`)
    .join("");
}

const HIGHLIGHT_KEY = "headline-highlight";
let replay: Replay | null = null;
function showClip(c: Clip, demo = false) {
  replay ??= new Replay($("replay-view"), $("replay-canvas") as HTMLCanvasElement, $("replay-cross"), $("replay-cap"));
  $("replay-h").querySelector("span")!.textContent = demo ? "Demo run" : "Best moment";
  $("replay-name").textContent = demo ? "Your shot goes here next" : c.name;
  $("replay").classList.toggle("demo", demo);
  $("replay").hidden = false;
  replay.play(c);
}
let shown = false;
try {
  const saved = JSON.parse(localStorage.getItem(HIGHLIGHT_KEY) ?? "null");
  if (isClip(saved)) {
    showClip(saved);
    shown = true;
  }
} catch {
  /* nothing saved yet, or unreadable: the demo below covers it */
}
// Before anyone has played: a demo moment, so the big screen is alive from the start.
if (!shown && isClip(DEMO_CLIP)) showClip(DEMO_CLIP, true);

listen((m) => {
  if (m.type === "live") {
    liveUntil = performance.now() + 2000;
    $("live").classList.remove("idle");
    $("live-score").innerHTML = `<b>${fmt(m.score)}</b>`;
    $("live-meta").textContent = m.stage ? `Stage ${m.stage} of 3 · streak ${m.streak}` : "Get ready";
  } else if (m.type === "event" || m.type === "tobeat") {
    void refresh();
  } else if (m.type === "highlight") {
    if (isClip(m.clip)) showClip(m.clip);
  } else if (m.type === "saved") {
    lastSavedId = m.entry.id;
    void refresh();
  } else {
    void refresh();
  }
});

// If the game window closes mid-run, the live panel falls back on its own.
setInterval(() => {
  if (performance.now() > liveUntil) {
    $("live").classList.add("idle");
    $("live-score").textContent = "Waiting for the next player";
    $("live-meta").textContent = "";
  }
}, 1000);
// Midnight rolls the day over without anyone touching the board; also a fallback if a message is lost.
setInterval(() => void refresh(), 15_000);

window.addEventListener("keydown", (ev) => {
  if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === "s") {
    ev.preventDefault();
    if (staff.open) staff.close();
    else {
      // Filled now, not on "toggle": that event is queued, and when it ran late it overwrote
      // what staff had already typed, so the event name was saved empty.
      eventInput.value = eventName();
      fillToBeat();
      staff.showModal();
    }
  }
});
$("close-staff").addEventListener("click", () => staff.close());
const eventInput = $("event-input") as HTMLInputElement;
$("event-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const name = cleanEvent(eventInput.value);
  eventInput.value = name;
  setEventName(name);
  void refresh();
});
const tbName = $("tobeat-name-in") as HTMLInputElement;
const tbScore = $("tobeat-score-in") as HTMLInputElement;
function fillToBeat() {
  const t = toBeat();
  tbName.value = t?.name ?? "";
  tbScore.value = t ? String(t.score) : "";
  $("tobeat-msg").textContent = t ? `Live on every screen: ${t.name}, ${fmt(t.score)}.` : "Not set: the title shows today's leader.";
}
$("tobeat-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const t = cleanToBeat({ name: tbName.value, score: tbScore.value });
  if (!t) {
    $("tobeat-msg").textContent = "Needs a name of 2 to 12 letters and a score from 1 to 200,000.";
    return;
  }
  setToBeat(t);
  fillToBeat();
  void refresh();
});
$("tobeat-clear").addEventListener("click", () => {
  setToBeat(null);
  fillToBeat();
  void refresh();
});
$("staff-list").addEventListener("click", (ev) => {
  const id = (ev.target as HTMLElement).closest("button")?.dataset.id;
  if (id) void removeEntry(id).then(refresh);
});
$("reset-day").addEventListener("click", () => {
  if (confirm("Clear every score from today? This cannot be undone.")) void clearDay(dayKey(Date.now())).then(refresh);
});
$("csv").addEventListener("click", () => {
  const blob = new Blob([toCsv(entries)], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `headline-${dayKey(Date.now())}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

void refresh();
registerOffline();
