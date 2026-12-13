import { test } from "node:test";
import assert from "node:assert/strict";
import { splitBatches, touchesBackup } from "./syncRules.ts";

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
