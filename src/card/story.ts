import type { Card } from "../core/card";

/**
 * The card as a 1080 x 1920 story image, drawn on a canvas on the phone itself: nothing is uploaded.
 * The page's player card on the same night-to-dusk sky, sized for a story post.
 */
const W = 1080;
const H = 1920;
const INK = "#f6f8fb";
const MUTED = "#b9c6d6";
const SUN = "#ffd166";
const SKY = "#3fb8f0";
const DARK = "#0d1420";
const PLATE = "#0d1420";
const PLATE2 = "#16213a";
const LINE = "rgba(246, 248, 251, 0.14)";
const TIER: Record<string, string> = { Rookie: "#8da2bd", Contender: "#3fb8f0", Pro: "#ffd166", Headliner: "#ff5a4e" };
const DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

/** The broadcast plate: square, with the top-right corner cut. */
function plate(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, cut: number) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + w - cut, y);
  g.lineTo(x + w, y + cut);
  g.lineTo(x + w, y + h);
  g.lineTo(x, y + h);
  g.closePath();
}

function wrap(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width > maxW && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export async function storyImage(c: Card, rank: string, tip: string, tier: string): Promise<Blob> {
  await Promise.all([
    document.fonts.load(`800 100px ${DISPLAY}`),
    document.fonts.load(`600 40px ${DISPLAY}`),
    document.fonts.load(`500 40px ${MONO}`),
  ]);
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#13213a");
  sky.addColorStop(0.46, "#2f62ad");
  sky.addColorStop(0.78, "#8fb3db");
  sky.addColorStop(1, "#ffc896");
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(150, 1620, 10, 150, 1620, 560);
  glow.addColorStop(0, "rgba(255, 241, 201, 0.8)");
  glow.addColorStop(1, "rgba(255, 241, 201, 0)");
  g.fillStyle = glow;
  g.fillRect(0, 1000, W, 920);

  const px = 90, pw = W - 180, cx = W / 2;
  const tierColor = TIER[tier] ?? TIER.Rookie;
  g.textBaseline = "alphabetic";

  // Measure the card first, so bug, card and footer sit as one block in the middle of the story.
  g.font = `600 44px ${DISPLAY}`;
  const lines = wrap(g, tip, pw - 160).slice(0, 4);
  const tipH = 96 + lines.length * 56;
  const ph = 1040 + tipH + 56;
  const top = Math.round(Math.max(90, (H - (210 + ph + 200)) / 2));
  const py = top + 210;

  // The bug, top left: HEADLINE | PLAYER CARD, and the day under it.
  g.font = `800 44px ${DISPLAY}`;
  g.letterSpacing = "3px";
  const showW = g.measureText("HEADLINE").width + 60;
  const kindW = g.measureText("PLAYER CARD").width + 60;
  g.fillStyle = PLATE;
  g.fillRect(px, top, showW, 84);
  g.fillStyle = SKY;
  plate(g, px + showW, top, kindW, 84, 26);
  g.fill();
  g.textAlign = "left";
  g.fillStyle = INK;
  g.fillText("HEADLINE", px + 30, top + 58);
  g.fillStyle = DARK;
  g.fillText("PLAYER CARD", px + showW + 30, top + 58);
  g.letterSpacing = "0px";
  const day = new Date(`${c.day}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const kicker = (c.event ? `${c.event} · ${day}` : day).toUpperCase();
  g.font = `600 36px ${DISPLAY}`;
  g.fillStyle = INK;
  g.fillText(kicker, px, top + 150, pw);

  // The card.
  const ty = py + 1040;
  plate(g, px, py, pw, ph, 64);
  g.fillStyle = PLATE;
  g.fill();
  g.fillStyle = tierColor;
  g.fillRect(px, py, pw - 64 + 18, 16);

  // tier tag and rank
  g.font = `800 54px ${DISPLAY}`;
  g.letterSpacing = "2px";
  const tt = tier.toUpperCase();
  const tw = g.measureText(tt).width + 72;
  g.fillRect(px, py + 16, tw, 92);
  g.fillStyle = DARK;
  g.fillText(tt, px + 36, py + 82);
  g.letterSpacing = "0px";
  g.textAlign = "right";
  g.font = `600 36px ${DISPLAY}`;
  g.fillStyle = MUTED;
  g.fillText(rank.toUpperCase(), px + pw - 50, py + 78, pw - tw - 100);

  g.textAlign = "center";
  g.font = `500 230px ${MONO}`;
  g.fillStyle = INK;
  g.letterSpacing = "28px";
  g.fillText(c.name, cx + 14, py + 400);
  g.letterSpacing = "0px";

  g.font = `500 150px ${MONO}`;
  g.fillStyle = SUN;
  const score = c.score.toLocaleString("en-US");
  const sw = g.measureText(score).width;
  g.font = `600 46px ${DISPLAY}`;
  const lw = g.measureText("POINTS").width;
  const sx = cx - (sw + 28 + lw) / 2;
  g.textAlign = "left";
  g.font = `500 150px ${MONO}`;
  g.fillText(score, sx, py + 600);
  g.font = `600 46px ${DISPLAY}`;
  g.fillStyle = MUTED;
  g.fillText("POINTS", sx + sw + 28, py + 600);

  const stats: [string, string][] = [
    ["PRE-AIMED", `${c.preAim}%`],
    ["REACTION", c.reactionMs === null ? "–" : `${c.reactionMs} ms`],
    ["HEADSHOTS", `${c.head}%`],
    ["TRADES", `${c.tradesWon}/${c.trades}`],
    ["ACCURACY", `${c.accuracy}%`],
    ["BEST STREAK", String(c.streak)],
  ];
  const gx = px + 50, gw = pw - 100, gy = py + 680, rh = 165;
  const cw = gw / 3;
  g.strokeStyle = LINE;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(gx, gy); g.lineTo(gx + gw, gy);
  g.moveTo(gx, gy + rh); g.lineTo(gx + gw, gy + rh);
  for (const k of [1, 2]) { g.moveTo(gx + k * cw, gy); g.lineTo(gx + k * cw, gy + 2 * rh); }
  g.stroke();
  g.textAlign = "center";
  stats.forEach(([k, v], i) => {
    const x = gx + (i % 3) * cw + cw / 2;
    const y = gy + Math.floor(i / 3) * rh;
    g.font = `600 32px ${DISPLAY}`;
    g.fillStyle = MUTED;
    g.fillText(k, x, y + 58);
    g.font = `500 ${i < 3 ? 60 : 50}px ${MONO}`;
    g.fillStyle = i < 3 ? INK : MUTED;
    g.fillText(v, x, y + 130, cw - 20);
  });

  g.fillStyle = PLATE2;
  g.fillRect(px + 50, ty, pw - 100, tipH);
  g.fillStyle = SKY;
  g.fillRect(px + 50, ty, 10, tipH);
  g.textAlign = "left";
  g.font = `800 34px ${DISPLAY}`;
  g.letterSpacing = "3px";
  g.fillText("ANALYST", px + 90, ty + 60);
  g.letterSpacing = "0px";
  g.font = `600 44px ${DISPLAY}`;
  g.fillStyle = INK;
  lines.forEach((l, i) => g.fillText(l, px + 90, ty + 120 + i * 56));

  // Under the card, on the warm end of the sky: where to play.
  const fy = py + ph + 140;
  g.font = `800 46px ${DISPLAY}`;
  g.letterSpacing = "2px";
  const foot = "PLAY AT HEADLINE-BOOTH.VERCEL.APP";
  const fw = g.measureText(foot).width + 60;
  g.fillStyle = PLATE;
  g.fillRect(cx - fw / 2, fy - 62, fw, 88);
  g.textAlign = "center";
  g.fillStyle = SUN;
  g.fillText(foot, cx, fy);

  return new Promise((ok, fail) => cv.toBlob((b) => (b ? ok(b) : fail(new Error("no image"))), "image/png"));
}
