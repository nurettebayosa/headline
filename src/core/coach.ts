import type { Summary } from "./session";

/**
 * One line of coaching from the numbers on the score card: the single habit that would add the
 * most points next time. Ordered by what a booth coach would fix first.
 */
export function coachTip(s: Summary): string {
  if (s.hits === 0) return "Rest your crosshair on a ring before they peek. Then all it takes is one click.";
  if (s.accuracy < 0.5) return "Fewer, surer clicks. A miss breaks your streak, so wait for the head and click once.";
  if (s.preAimRate < 0.4) {
    const quick = s.medianReactionMs !== null && s.medianReactionMs < 380;
    return `${quick ? "Your hands are quick. " : ""}Park your crosshair where the head will be before they peek, and the fast click comes for free.`;
  }
  if (s.trades > 0 && s.tradesWon / s.trades < 0.5) return "When a teammate goes down, the shooter is exposed for a moment. Look where the tag came from and trade.";
  if (s.headRate < 0.6) return "Aim a little higher. Heads score double, and the rings sit at head height.";
  if (s.peeks > 0 && s.hits / s.peeks < 0.6) return "Listen for footsteps. They come from the side they're about to peek.";
  return "Clean run. Next step: hold the far angles too. Stage 3 rewards remembering all six.";
}
