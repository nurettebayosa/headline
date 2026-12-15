import { describe, expect, it } from "vitest";
import { cardLink, decodeCard, encodeCard, type Card } from "../src/core/card";
import { encodeQr } from "../src/core/qr";

const card: Card = { name: "QAE", score: 116438, reactionMs: 512, preAim: 64, head: 96, tradesWon: 7, trades: 17, accuracy: 87, streak: 15, peeks: 58, hits: 51, rank: 2, players: 41, day: "2026-12-15" };

describe("skill card link", () => {
  it("round-trips every field", () => {
    expect(decodeCard(encodeCard(card))).toEqual(card);
    expect(decodeCard("#" + encodeCard({ ...card, reactionMs: null }))).toEqual({ ...card, reactionMs: null });
  });
  it("stays short enough for a small QR code", () => {
    const worst = { ...card, score: 9_999_999, reactionMs: 99_999, tradesWon: 99, trades: 99, streak: 99, peeks: 99, hits: 99, rank: 999, players: 999 };
    expect(cardLink(worst).length).toBeLessThanOrEqual(106);
    expect(encodeQr(cardLink(worst)).size).toBeLessThanOrEqual(41);
  });
  it("refuses links that are not cards", () => {
    for (const bad of ["", "#", "2.QAE.1.1.1.1.1.1.1.1.1.1.1.20261215", "1.qae.1.1.1.1.1.1.1.1.1.1.1.1.20261215", "1.QAE.1.1.2t.1.1.1.1.1.1.1.1.1.20261215",
      "1.QAE.1.1.1.1.5.2.1.1.1.1.1.1.20261215", "1.QAE.1.1.1.1.1.1.1.1.1.1.3.2.20261215", "1.QAE.1.1.1.1.1.1.1.1.2.3.1.1.20261215", "1.<b>.1.1.1.1.1.1.1.1.1.1.1.1.20261215", "1.QAE.1.1.1.1.1.1.1.1.1.1.1.1.2026121"])
      expect(decodeCard(bad), bad).toBeNull();
  });
});

describe("QR encoder", () => {
  it("picks the smallest version that fits, with finder patterns in three corners", () => {
    expect(encodeQr("A").size).toBe(21);
    expect(encodeQr("x".repeat(30)).size).toBe(29);
    expect(() => encodeQr("x".repeat(107))).toThrow();
    const { size, modules: m } = encodeQr(cardLink(card));
    for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      for (let i = 0; i < 7; i++) expect(m[y][x + i] && m[y + 6][x + i] && m[y + i][x] && m[y + i][x + 6]).toBe(true);
      expect(m[y + 1][x + 1]).toBe(false);
      expect(m[y + 3][x + 3]).toBe(true);
    }
    expect(m[size - 8][8]).toBe(true); // the dark module
  });
  it("writes a valid format word: both copies agree and the BCH check holds", () => {
    const { size, modules: m } = encodeQr(cardLink(card));
    const a: number[] = [];
    for (let i = 0; i <= 5; i++) a.push(+m[i][8]);
    a.push(+m[7][8], +m[8][8], +m[8][7]);
    for (let i = 9; i < 15; i++) a.push(+m[8][14 - i]);
    const b: number[] = [];
    for (let i = 0; i < 8; i++) b.push(+m[8][size - 1 - i]);
    for (let i = 8; i < 15; i++) b.push(+m[size - 15 + i][8]);
    expect(a).toEqual(b);
    const word = a.reduce((acc, bit, i) => acc | (bit << i), 0) ^ 0x5412;
    expect(word >>> 13).toBe(0); // level M
    let rem = word >>> 10;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    expect(rem & 0x3ff).toBe(word & 0x3ff);
  });
});
