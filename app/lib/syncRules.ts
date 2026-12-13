/** Fields of a song that are backed up to the server. `duration` is intentionally not a trigger. */
export const BACKED_UP = ["title", "artist", "codec", "trim"];
/**
 * Whether a Dexie "updating" modification set touches a backed-up field. Nested changes arrive
 * as dotted keys ("trim.start"), so only the part before the first dot counts.
 */
export const touchesBackup = (mods: object) =>
  Object.keys(mods).some((k) => BACKED_UP.includes(k.split(".")[0]));

/** Split `items` into batches of at most `maxCount` items and about `maxBytes` of UTF-8 JSON. */
export function splitBatches<T>(
  items: T[],
  maxCount: number,
  maxBytes: number,
  size: (item: T) => number = (x) =>
    new TextEncoder().encode(JSON.stringify(x)).length,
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

/**
 * What to send for a dirty item. A delete goes out only for a recorded "del" of an item that is
 * gone; "up" of an absent item (an aborted receive/restore whose hook already fired) sends
 * nothing; "del" of an item that is back on the phone becomes an "up".
 */
export const decideSync = (
  op: "up" | "del",
  present: boolean,
): "up" | "del" | "drop" => (present ? "up" : op === "del" ? "del" : "drop");

/** Count one more change of an entry. */
export const bumpSeq = (seq: Record<string, number>, key: string) => {
  seq[key] = (seq[key] ?? 0) + 1;
};
/**
 * Whether a dirty entry may be cleared after its batch was sent: the op and the change counter
 * must both be what the snapshot saw (a same-op re-mark during the request keeps it dirty).
 * Entries without a counter (read from storage, never marked this session) count as 0.
 */
export const stillSent = (
  nowOp: string | undefined,
  snapOp: string | undefined,
  nowSeq = 0,
  snapSeq = 0,
) => nowOp === snapOp && nowSeq === snapSeq;
