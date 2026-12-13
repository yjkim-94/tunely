/** Fields of a song that are backed up to the server. `duration` is intentionally not a trigger. */
export const BACKED_UP = ["title", "artist", "codec", "trim"];
/**
 * Whether a Dexie "updating" modification set touches a backed-up field. Nested changes arrive
 * as dotted keys ("trim.start"), so only the part before the first dot counts.
 */
export const touchesBackup = (mods: object) =>
  Object.keys(mods).some((k) => BACKED_UP.includes(k.split(".")[0]));

/** Split `items` into batches of at most `maxCount` items and about `maxBytes` of JSON. */
export function splitBatches<T>(
  items: T[],
  maxCount: number,
  maxBytes: number,
  size: (item: T) => number = (x) => JSON.stringify(x).length,
): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let bytes = 0;
  for (const it of items) {
    const n = size(it);
    if (cur.length && (cur.length >= maxCount || bytes + n > maxBytes)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(it);
    bytes += n;
  }
  if (cur.length) out.push(cur);
  return out;
}
