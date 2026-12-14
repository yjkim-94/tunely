/** Pull-to-refresh maths (DESIGN.md 10.1). Pure so it can be tested without a DOM. */

/** The indicator never goes further than this, however far the finger travels. */
export const PULL_MAX = 96;
/** Letting go at or past this distance refreshes. */
export const PULL_THRESHOLD = 64;
/** Finger travel (px) before a gesture is judged vertical or not. */
const SLOP = 8;
/** Higher means a longer, softer pull before reaching PULL_MAX. */
const RESISTANCE = 100;

/** Indicator distance for a finger that moved `dy` px down: trails the finger, saturates at PULL_MAX. */
export function pullDistance(dy: number): number {
  if (!(dy > 0)) return 0;
  return PULL_MAX * (1 - Math.exp(-dy / RESISTANCE));
}

/** Icon turn (degrees) while pulling: 180 at the threshold, none when the user asked for reduced motion. */
export function pullRotation(distance: number, reduced: boolean): number {
  if (reduced) return 0;
  return Math.min(Math.max(distance, 0) / PULL_THRESHOLD, 1) * 180;
}

export function shouldRefresh(distance: number): boolean {
  return distance >= PULL_THRESHOLD;
}

/** First few pixels decide: downward and mostly vertical is a pull, anything else is left alone. */
export function pullIntent(
  dx: number,
  dy: number,
): "undecided" | "pull" | "ignore" {
  if (Math.hypot(dx, dy) < SLOP) return "undecided";
  if (dy > 0 && Math.abs(dy) > Math.abs(dx)) return "pull";
  return "ignore";
}
