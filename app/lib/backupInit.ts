/** Only YouTube tracks can be restored; files imported in older versions are skipped. */
export const VIDEO = /^[A-Za-z0-9_-]{11}$/;

/** What the first full backup marks as changed: every playlist and every restorable song. */
export function initialMarks(
  trackIds: string[],
  playlistIds: string[],
): { t: Record<string, "up">; p: Record<string, "up"> } {
  const t: Record<string, "up"> = {};
  const p: Record<string, "up"> = {};
  for (const id of trackIds) if (VIDEO.test(id)) t[id] = "up";
  for (const id of playlistIds) p[id] = "up";
  return { t, p };
}
