type Rand = () => number;
/** Fisher–Yates */
export const shuffled = <T>(arr: T[], rand: Rand = Math.random) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
/** Start a list at `first`: its base order, and the play order (shuffled after `first` when on). */
export function startQueue(
  ids: string[],
  first: string,
  shuffleOn: boolean,
  rand: Rand = Math.random,
) {
  const unique = [...new Set(ids)];
  const index = unique.indexOf(first);
  // A fresh sequential play starts a full pass, even from the bottom of the library.
  if (!shuffleOn && index > 0) {
    const queue = [...unique.slice(index), ...unique.slice(0, index)];
    return { base: queue, queue };
  }
  const base = index < 0 ? [first, ...unique] : unique;
  return {
    base,
    queue: shuffleOn
      ? [first, ...shuffled(base.filter((id) => id !== first), rand)]
      : base,
  };
}
/** Turn shuffle on: the playing song stays first, the current order becomes the base. */
export const shuffleOn = (q: string[], cur?: string, rand: Rand = Math.random) => ({
  queue:
    cur && q.includes(cur)
      ? [cur, ...shuffled(q.filter((id) => id !== cur), rand)]
      : shuffled(q, rand),
  base: q,
});
/** Turn shuffle off: back to the base order, extra songs added meanwhile at the end. */
export function shuffleOff(q: string[], base: string[]) {
  const inQ = new Set(q);
  const inBase = new Set(base);
  return [...base.filter((id) => inQ.has(id)), ...q.filter((id) => !inBase.has(id))];
}
/** Put `uniq` after the current song ("next") or at the end, removing earlier copies. */
export function insertIds(
  arr: string[],
  uniq: string[],
  where: "next" | "end",
  cur?: string,
) {
  const rest = arr.filter((id) => !uniq.includes(id));
  if (where === "end") return [...rest, ...uniq];
  rest.splice(rest.indexOf(cur || "") + 1, 0, ...uniq);
  return rest;
}
/** New round: reshuffled, never starting with the song that just played. */
export function reshuffleOrder(ids: string[], cur?: string, rand: Rand = Math.random) {
  const order = shuffled(ids, rand);
  if (order[0] === cur) [order[0], order[1]] = [order[1], order[0]];
  return order;
}
export type NextPick =
  | { type: "queue-end" }
  | { type: "restart" }
  | { type: "play"; id: string; order: string[] };
/**
 * Which song comes `delta` steps from the current one. `reshuffle` is called when the queue
 * wraps around (it decides the new round's order).
 */
export function pickNext(p: {
  ids: string[];
  here: number;
  delta: number;
  ended: boolean;
  repeat: "off" | "all" | "one";
  reshuffle: (ids: string[]) => string[];
}): NextPick {
  const { ids, here, delta, ended, repeat } = p;
  let i = here + delta;
  let order = ids;
  if (i >= ids.length) {
    if (ended && repeat !== "all") return { type: "queue-end" };
    i = 0;
    order = p.reshuffle(ids);
  }
  if (i < 0) {
    // First song, nothing before it: just restart it.
    if (here >= 0 && repeat === "off") return { type: "restart" };
    i = ids.length - 1;
  }
  return { type: "play", id: order[i], order };
}
/** Song after the current one for the sleep timer ("이 곡 끝나면"). */
export function sleepNext(
  ids: string[],
  cur: string | undefined,
  repeat: "off" | "all" | "one",
  reshuffle: (ids: string[]) => string[],
) {
  const i = ids.indexOf(cur || "") + 1;
  return i < ids.length ? ids[i] : repeat === "all" ? reshuffle(ids)[0] : undefined;
}
/** 되돌리기: put removed songs back at their old places (best effort). */
export function restoreRemoved(cur: string[], old: string[], removed: string[]) {
  const out = cur.filter((id) => !removed.includes(id));
  old.forEach((id, i) => {
    if (!removed.includes(id) || out.includes(id)) return;
    let at = 0;
    for (let k = i - 1; k >= 0; k--) {
      const p = out.indexOf(old[k]);
      if (p >= 0) {
        at = p + 1;
        break;
      }
    }
    out.splice(at, 0, id);
  });
  return out;
}
/** Saved player state -> queue/base (values saved by older versions kept no base order). */
export function restoreQueue(
  s: { id?: string; queue: string[]; base?: string[]; shuffle: boolean },
  rand: Rand = Math.random,
) {
  if (s.shuffle && !s.base) {
    const q = [...new Set(s.queue)];
    return {
      queue:
        s.id && q.includes(s.id)
          ? [s.id, ...shuffled(q.filter((id) => id !== s.id), rand)]
          : shuffled(q, rand),
      base: q,
    };
  }
  return { queue: s.queue, base: s.base ?? s.queue };
}
/**
 * Song worth loading into memory ahead of time: what next() would play after the current one
 * ends. Repeat-one: the same song; queue end with repeat off: none; repeat all: the first one
 * (a reshuffled round may pick another, which only costs a missed prefetch).
 */
export function prefetchNextId(
  ids: string[],
  cur: string | undefined,
  repeat: "off" | "all" | "one",
): string | undefined {
  if (!ids.length) return undefined;
  if (repeat === "one") return cur;
  const i = ids.indexOf(cur || "") + 1;
  if (i < ids.length) return ids[i];
  return repeat === "all" ? ids[0] : undefined;
}
