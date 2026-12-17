import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/800.css";
import "@fontsource/jetbrains-mono/500.css";
import "../style.css";
import "./card.css";
import { decodeCard, summaryOf } from "../core/card";
import { coachTip } from "../core/coach";
import { storyImage } from "./story";
import { tierOf } from "../core/tobeat";

/** The phone side of the QR on the score screen: everything comes from the #fragment. */
const $ = (id: string) => document.getElementById(id)!;
const card = decodeCard(location.hash);

if (!card) {
  $("broken").hidden = false;
} else {
  $("sheet").hidden = false;
  const fmt = (n: number) => n.toLocaleString("en-US");
  const day = new Date(`${card.day}T12:00:00`);
  const dayText = day.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  $("c-day").textContent = card.event ? `${card.event} · ${dayText}` : dayText;
  $("c-day").setAttribute("datetime", card.day);
  $("c-name").textContent = card.name;
  $("c-score").textContent = fmt(card.score);
  const tier = tierOf(card.score);
  $("c-card").dataset.tier = tier.name;
  $("c-tier").textContent = tier.name;
  $("c-next").textContent = tier.next
    ? `${fmt(tier.next.min - card.score)} to ${tier.next.name}`
    : "Top tier. Nothing above this but the pros.";
  const of = card.players === 1 ? "the first player that day" : `${card.players} players that day`;
  $("c-rank").textContent = card.rank === 1 ? `Top score · ${of}` : `#${card.rank} of ${of}`;
  const rows: [string, string][] = [
    ["Pre-aimed", `${card.preAim}%`],
    ["Reaction", card.reactionMs === null ? "–" : `${card.reactionMs} ms`],
    ["Headshots", `${card.head}%`],
    ["Trades", `${card.tradesWon}/${card.trades}`],
    ["Accuracy", `${card.accuracy}%`],
    ["Best streak", String(card.streak)],
  ];
  const stats = $("c-stats");
  for (const [k, v] of rows) {
    const div = document.createElement("div");
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = k;
    dd.textContent = v;
    div.append(dt, dd);
    stats.append(div);
  }
  $("c-tip").textContent = coachTip(summaryOf(card));
  document.title = `${card.name} · ${fmt(card.score)} · Headline`;

  const save = $("c-save") as HTMLButtonElement;
  save.addEventListener("click", async () => {
    save.disabled = true;
    try {
      const blob = await storyImage(card, $("c-rank").textContent ?? "", $("c-tip").textContent ?? "", tier.name);
      const file = new File([blob], `headline-${card.name}-${card.day}.png`, { type: "image/png" });
      // Phones: the share sheet saves to photos or posts straight to a story. Elsewhere: a download.
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
      else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }
    } catch {
      /* the share sheet was closed */
    } finally {
      save.disabled = false;
    }
  });

  const share = $("c-share") as HTMLButtonElement;
  share.addEventListener("click", async () => {
    const data = { title: "Headline skill card", text: `${card.name} scored ${fmt(card.score)} in Headline.`, url: location.href };
    try {
      if (navigator.share) await navigator.share(data);
      else {
        await navigator.clipboard.writeText(location.href);
        share.textContent = "Link copied";
      }
    } catch {
      /* the share sheet was closed: nothing to do */
    }
  });
}

// A new card pasted into the same tab only changes the #fragment: start over with it.
window.addEventListener("hashchange", () => location.reload());
