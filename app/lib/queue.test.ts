import test from "node:test";
import assert from "node:assert/strict";
import {
  insertIds,
  pickNext,
  prefetchNextId,
  restoreQueue,
  restoreRemoved,
  reshuffleOrder,
  shuffleOff,
  shuffleOn,
  shuffled,
  sleepNext,
  startQueue,
} from "./queue.ts";

// Deterministic "random": always 0 -> each swap picks index 0.
const zero = () => 0;
const sorted = (a: string[]) => [...a].sort();

test("shuffled keeps the same items and does not mutate", () => {
  const src = ["a", "b", "c", "d"];
  const out = shuffled(src, zero);
  assert.deepEqual(sorted(out), sorted(src));
  assert.deepEqual(src, ["a", "b", "c", "d"]);
});

test("a new sequential queue starts at the selected song and visits each song once", () => {
  assert.deepEqual(startQueue(["a", "b", "a"], "b", false), {
    base: ["b", "a"],
    queue: ["b", "a"],
  });
  const ids = ["a", "b", "c", "d"];
  for (const [i, id] of ids.entries()) {
    const { queue, base } = startQueue(ids, id, false);
    assert.deepEqual(queue, [...ids.slice(i), ...ids.slice(0, i)]);
    assert.deepEqual(base, queue);
    assert.equal(prefetchNextId(queue, id, "off"), ids[(i + 1) % ids.length]);
    assert.equal(prefetchNextId(queue, queue.at(-1), "off"), undefined);
  }
  assert.deepEqual(startQueue(["a"], "a", false).queue, ["a"]);
  assert.deepEqual(startQueue(["a"], "z", false).base, ["z", "a"]);
});

test("startQueue with shuffle starts with the chosen song", () => {
  const r = startQueue(["a", "b", "c", "d"], "c", true, zero);
  assert.equal(r.queue[0], "c");
  assert.deepEqual(sorted(r.queue), ["a", "b", "c", "d"]);
  assert.deepEqual(r.base, ["a", "b", "c", "d"]);
});

test("shuffleOn / shuffleOff round trip restores the base order", () => {
  const q = ["a", "b", "c", "d"];
  const on = shuffleOn(q, "b", zero);
  assert.equal(on.queue[0], "b");
  assert.deepEqual(on.base, q);
  assert.deepEqual(shuffleOff(on.queue, on.base), q);
});

test("shuffleOff drops removed songs and appends new ones", () => {
  assert.deepEqual(shuffleOff(["c", "x", "a"], ["a", "b", "c"]), ["a", "c", "x"]);
});

test("insertIds next / end", () => {
  assert.deepEqual(insertIds(["a", "b", "c"], ["x"], "next", "a"), ["a", "x", "b", "c"]);
  assert.deepEqual(insertIds(["a", "b", "c"], ["c", "x"], "end"), ["a", "b", "c", "x"]);
  assert.deepEqual(insertIds(["a", "b", "c"], ["c"], "next", "a"), ["a", "c", "b"]);
});

test("reshuffleOrder never starts with the song that just played", () => {
  for (const cur of ["a", "b", "c"]) {
    const o = reshuffleOrder(["a", "b", "c"], cur, zero);
    assert.notEqual(o[0], cur);
    assert.deepEqual(sorted(o), ["a", "b", "c"]);
  }
});

const same = (ids: string[]) => ids;
test("pickNext moves forward and back", () => {
  const base = { ids: ["a", "b", "c"], ended: false, repeat: "off" as const, reshuffle: same };
  assert.deepEqual(pickNext({ ...base, here: 0, delta: 1 }), {
    type: "play",
    id: "b",
    order: ["a", "b", "c"],
  });
  assert.equal((pickNext({ ...base, here: 1, delta: -1 }) as { id: string }).id, "a");
});

test("pickNext at the queue end", () => {
  const base = { ids: ["a", "b"], here: 1, delta: 1, reshuffle: same };
  assert.deepEqual(pickNext({ ...base, ended: true, repeat: "off" }), { type: "queue-end" });
  // Manual next wraps around even with repeat off.
  assert.equal((pickNext({ ...base, ended: false, repeat: "off" }) as { id: string }).id, "a");
  assert.equal((pickNext({ ...base, ended: true, repeat: "all" }) as { id: string }).id, "a");
});

test("pickNext before the first song", () => {
  const base = { ids: ["a", "b", "c"], here: 0, delta: -1, ended: false, reshuffle: same };
  assert.deepEqual(pickNext({ ...base, repeat: "off" }), { type: "restart" });
  assert.equal((pickNext({ ...base, repeat: "all" }) as { id: string }).id, "c");
});

test("pickNext uses the reshuffled order after wrapping", () => {
  const r = pickNext({
    ids: ["a", "b", "c"],
    here: 2,
    delta: 1,
    ended: true,
    repeat: "all",
    reshuffle: (x) => [...x].reverse(),
  });
  assert.deepEqual(r, { type: "play", id: "c", order: ["c", "b", "a"] });
});

test("pickNext when the current song is not in the queue", () => {
  const base = { ids: ["a", "b"], ended: false, repeat: "off" as const, reshuffle: same };
  assert.equal((pickNext({ ...base, here: -1, delta: 1 }) as { id: string }).id, "a");
  assert.equal((pickNext({ ...base, here: -1, delta: -1 }) as { id: string }).id, "b");
});

test("sleepNext", () => {
  assert.equal(sleepNext(["a", "b"], "a", "off", same), "b");
  assert.equal(sleepNext(["a", "b"], "b", "off", same), undefined);
  assert.equal(sleepNext(["a", "b"], "b", "all", same), "a");
});

test("restoreRemoved puts songs back near their old neighbours", () => {
  assert.deepEqual(restoreRemoved(["a", "c"], ["a", "b", "c"], ["b"]), ["a", "b", "c"]);
  assert.deepEqual(restoreRemoved(["c"], ["a", "b", "c"], ["a", "b"]), ["a", "b", "c"]);
});

test("restoreQueue: new and old save formats", () => {
  assert.deepEqual(restoreQueue({ queue: ["a", "b"], base: ["b", "a"], shuffle: true }), {
    queue: ["a", "b"],
    base: ["b", "a"],
  });
  assert.deepEqual(restoreQueue({ queue: ["a", "b"], shuffle: false }), {
    queue: ["a", "b"],
    base: ["a", "b"],
  });
  const old = restoreQueue({ id: "b", queue: ["a", "b", "c"], shuffle: true }, zero);
  assert.equal(old.queue[0], "b");
  assert.deepEqual(old.base, ["a", "b", "c"]);
});

test("prefetchNextId follows next(): next song, repeat-one, queue end, repeat all", () => {
  const ids = ["a", "b", "c"];
  assert.equal(prefetchNextId(ids, "a", "off"), "b");
  assert.equal(prefetchNextId(ids, "b", "all"), "c");
  assert.equal(prefetchNextId(ids, "c", "off"), undefined);
  assert.equal(prefetchNextId(ids, "c", "all"), "a");
  assert.equal(prefetchNextId(ids, "b", "one"), "b");
  assert.equal(prefetchNextId([], "a", "all"), undefined);
  assert.equal(prefetchNextId(ids, undefined, "off"), "a");
  assert.equal(prefetchNextId(ids, "zzz", "off"), "a");
});
