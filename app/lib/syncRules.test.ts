import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bumpSeq,
  stillSent,
  decideSync,
  splitBatches,
  touchesBackup,
} from "./syncRules.ts";

test("touchesBackup sees dotted trim keys and ignores duration/peaks/art", () => {
  assert.equal(touchesBackup({ "trim.start": 3 }), true);
  assert.equal(touchesBackup({ trim: undefined }), true);
  assert.equal(touchesBackup({ title: "a" }), true);
  assert.equal(touchesBackup({ duration: 3, peaks: [1], art: 1 }), false);
});
test("splitBatches caps count and bytes", () => {
  assert.deepEqual(
    splitBatches([1, 2, 3, 4, 5], 2, 99, () => 1),
    [[1, 2], [3, 4], [5]],
  );
  assert.deepEqual(
    splitBatches([1, 2, 3], 10, 5, () => 3),
    [[1], [2], [3]],
  );
  assert.deepEqual(splitBatches([], 2, 5), []);
});
test("decideSync covers all four combinations", () => {
  assert.equal(decideSync("up", true), "up");
  assert.equal(decideSync("up", false), "drop");
  assert.equal(decideSync("del", true), "up");
  assert.equal(decideSync("del", false), "del");
});
test("splitBatches measures UTF-8 bytes (Korean is 3 bytes per character)", () => {
  const row = "가나다라마"; // 5 chars, 15 bytes + 2 quotes
  assert.deepEqual(splitBatches([row, row], 10, 30), [[row], [row]]);
});
test("a same-op re-mark during a flush is not cleared", () => {
  const seq: Record<string, number> = {};
  bumpSeq(seq, "t:a");
  const seen = { ...seq };
  assert.equal(stillSent("up", "up", seq["t:a"], seen["t:a"]), true);
  bumpSeq(seq, "t:a");
  assert.equal(stillSent("up", "up", seq["t:a"], seen["t:a"]), false);
  assert.equal(stillSent("del", "up", 1, 1), false);
  assert.equal(stillSent("up", "up", undefined, undefined), true);
});
