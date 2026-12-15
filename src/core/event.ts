/**
 * The event's name, typed by staff on the board's panel: text only, so organisers can label the
 * booth without anyone shipping their logo. Kept short so it fits the card link and the QR.
 */
export const EVENT_MAX = 28;

/** Letters, digits, spaces and a little punctuation; trimmed and capped. Anything else is dropped. */
export function cleanEvent(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} &'!:+\-·]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, EVENT_MAX)
    .trim();
}
