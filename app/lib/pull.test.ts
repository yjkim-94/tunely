import test from "node:test";
import assert from "node:assert/strict";
import {
  PULL_MAX,
  PULL_THRESHOLD,
  pullDistance,
  pullIntent,
  pullRotation,
  shouldRefresh,
} from "./pull.ts";

test("pullDistance starts at 0 and never goes negative", () => {
  assert.equal(pullDistance(0), 0);
  assert.equal(pullDistance(-30), 0);
});

test("pullDistance grows with the finger but resists and stays under the max", () => {
  let prev = 0;
  for (const dy of [10, 40, 80, 120, 200, 400, 2000]) {
    const d = pullDistance(dy);
    assert.ok(d > prev, `${dy} should move further than the previous step`);
    assert.ok(d <= PULL_MAX, `${dy} -> ${d} exceeds ${PULL_MAX}`);
    assert.ok(d < dy, "resistance: indicator trails the finger");
    prev = d;
  }
  assert.equal(PULL_MAX, 96);
});

test("shouldRefresh needs 64px", () => {
  assert.equal(PULL_THRESHOLD, 64);
  assert.equal(shouldRefresh(63), false);
  assert.equal(shouldRefresh(63.9), false);
  assert.equal(shouldRefresh(64), true);
  assert.equal(shouldRefresh(96), true);
});

test("a deliberate pull of ~110px reaches the threshold", () => {
  assert.equal(shouldRefresh(pullDistance(60)), false);
  assert.equal(shouldRefresh(pullDistance(130)), true);
});

test("pullIntent waits for a few pixels, then splits vertical pull from the rest", () => {
  assert.equal(pullIntent(0, 3), "undecided");
  assert.equal(pullIntent(2, 5), "undecided");
  assert.equal(pullIntent(1, 12), "pull");
  assert.equal(pullIntent(5, 12), "pull");
  assert.equal(pullIntent(14, 12), "ignore");
  assert.equal(pullIntent(12, 12), "ignore");
  assert.equal(pullIntent(0, -12), "ignore");
});

test("pullRotation turns 180 degrees by the threshold and never when motion is reduced", () => {
  assert.equal(pullRotation(0, false), 0);
  assert.equal(pullRotation(PULL_THRESHOLD / 2, false), 90);
  assert.equal(pullRotation(PULL_THRESHOLD, false), 180);
  assert.equal(pullRotation(PULL_MAX, false), 180);
  for (const d of [0, 20, PULL_THRESHOLD, PULL_MAX])
    assert.equal(pullRotation(d, true), 0);
});
