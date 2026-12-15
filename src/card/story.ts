import type { Card } from "../core/card";

/**
 * The card as a 1080 x 1920 story image, drawn on a canvas on the phone itself: nothing is uploaded.
 * Same sky, same pills as the page, sized for a story post.
 */
const W = 1080;
const H = 1920;
const INK = "#f6f8fb";
const MUTED = "#b9c6d6";
const SUN = "#ffd166";
const SKY = "#3fb8f0";
const DARK = "#1b2434";
const DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

function rounded(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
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

export async function storyImage(c: Card, rank: string, tip: string): Promise<Blob> {
  await Promise.all([
    document.fonts.load(`italic 800 100px ${DISPLAY}`),
    document.fonts.load(`600 40px ${DISPLAY}`),
    document.fonts.load(`500 40px ${MONO}`),
  ]);
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#2f62ad");
  sky.addColorStop(0.4, "#5a86c4");
  sky.addColorStop(0.66, "#8fb3db");
  sky.addColorStop(1, "#ffc896");
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  // the sun, low on the left, as in the game
  const sun = g.createRadialGradient(150, 1500, 10, 150, 1500, 520);
  sun.addColorStop(0, "rgba(255, 241, 201, 0.85)");
  sun.addColorStop(1, "rgba(255, 241, 201, 0)");
  g.fillStyle = sun;
  g.fillRect(0, 900, W, 1020);

  const px = 90, py = 150, pw = W - 180;
  const gy = py + 900, gap = 22, th = 160;
  const ty = gy + 2 * th + gap + 40;
  g.font = `600 44px ${DISPLAY}`;
  const lines = wrap(g, tip, pw - 160).slice(0, 4);
  const tipH = 90 + lines.length * 56;
  // The panel ends just under the tip, however many lines it took.
  const ph = ty + tipH + 50 - py;
  rounded(g, px, py, pw, ph, 48);
  g.fillStyle = "rgba(13, 27, 46, 0.9)";
  g.fill();
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  const cx = W / 2;

  g.font = `italic 800 132px ${DISPLAY}`;
  g.fillStyle = INK;
  g.fillText("HEADLINE", cx, py + 170);
  g.font = `600 40px ${DISPLAY}`;
  g.fillStyle = MUTED;
  const day = new Date(`${c.day}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const kicker = c.event ? `${c.event}  ·  ${day}` : `SKILL CARD  ·  ${day}`;
  g.fillText(kicker.toUpperCase(), cx, py + 235, pw - 80);

  g.font = `500 230px ${MONO}`;
  g.fillStyle = INK;
  g.letterSpacing = "28px";
  g.fillText(c.name, cx + 14, py + 500);
  g.letterSpacing = "0px";

  g.font = `italic 800 180px ${DISPLAY}`;
  g.fillStyle = SUN;
  const score = c.score.toLocaleString("en-US");
  const sw = g.measureText(score).width;
  g.font = `italic 800 52px ${DISPLAY}`;
  const lw = g.measureText("POINTS").width;
  const sx = cx - (sw + 24 + lw) / 2;
  g.textAlign = "left";
  g.font = `italic 800 180px ${DISPLAY}`;
  g.fillText(score, sx, py + 700);
  g.font = `italic 800 52px ${DISPLAY}`;
  g.fillStyle = MUTED;
  g.fillText("POINTS", sx + sw + 24, py + 700);
  g.textAlign = "center";

  // rank, on a slanted sun tag
  g.font = `italic 800 50px ${DISPLAY}`;
  const rt = rank.toUpperCase();
  const rw = g.measureText(rt).width + 80;
  const ry = py + 760;
  g.beginPath();
  g.moveTo(cx - rw / 2 + 22, ry);
  g.lineTo(cx + rw / 2, ry);
  g.lineTo(cx + rw / 2 - 22, ry + 76);
  g.lineTo(cx - rw / 2, ry + 76);
  g.closePath();
  g.fillStyle = SUN;
  g.fill();
  g.fillStyle = DARK;
  g.fillText(rt, cx, ry + 56);

  const stats: [string, string][] = [
    ["REACTION", c.reactionMs === null ? "–" : `${c.reactionMs} ms`],
    ["PRE-AIMED", `${c.preAim}%`],
    ["HEADSHOTS", `${c.head}%`],
    ["TRADES", `${c.tradesWon}/${c.trades}`],
    ["ACCURACY", `${c.accuracy}%`],
    ["BEST STREAK", String(c.streak)],
  ];
  const gx = px + 50;
  const tw = (pw - 100 - gap * 2) / 3;
  stats.forEach(([k, v], i) => {
    const x = gx + (i % 3) * (tw + gap);
    const y = gy + Math.floor(i / 3) * (th + gap);
    rounded(g, x, y, tw, th, 24);
    g.fillStyle = "rgba(255, 255, 255, 0.08)";
    g.fill();
    g.font = `600 34px ${DISPLAY}`;
    g.fillStyle = MUTED;
    g.fillText(k, x + tw / 2, y + 58);
    g.font = `500 60px ${MONO}`;
    g.fillStyle = INK;
    g.fillText(v, x + tw / 2, y + 128);
  });

  rounded(g, px + 50, ty, pw - 100, tipH, 24);
  g.fillStyle = "rgba(63, 184, 240, 0.16)";
  g.fill();
  g.textAlign = "left";
  g.font = `italic 800 34px ${DISPLAY}`;
  g.fillStyle = SKY;
  g.fillText("NEXT RUN", px + 80, ty + 58);
  g.font = `600 44px ${DISPLAY}`;
  g.fillStyle = INK;
  lines.forEach((l, i) => g.fillText(l, px + 80, ty + 116 + i * 56));
  g.textAlign = "center";

  // Under the panel, on the warm end of the sky: where to play.
  g.font = `italic 800 46px ${DISPLAY}`;
  g.fillStyle = DARK;
  g.fillText("PLAY AT HEADLINE-BOOTH.VERCEL.APP", cx, Math.max(py + ph + 110, H - 90));

  return new Promise((ok, fail) => cv.toBlob((b) => (b ? ok(b) : fail(new Error("no image"))), "image/png"));
}
