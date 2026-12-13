import test from "node:test";
import assert from "node:assert/strict";
import { rangeStep, trackRange } from "./range.ts";

test("trackRange without trim", () => {
  assert.deepEqual(trackRange({ duration: 200 }), { start: 0, end: 200, length: 200, trimmed: false });
  assert.deepEqual(trackRange(undefined, 50), { start: 0, end: 50, length: 50, trimmed: false });
});

test("trackRange with trim is clamped to the file", () => {
  const t = { duration: 200, trim: { start: 10, end: 500 } };
  assert.deepEqual(trackRange(t), { start: 10, end: 200, length: 190, trimmed: true });
  assert.deepEqual(trackRange(t, 100), { start: 10, end: 100, length: 90, trimmed: true });
  assert.equal(trackRange({ duration: 5, trim: { start: -3, end: 4 } }).start, 0);
});

const base = { start: 10, end: 60, on: true, advanced: false, canFade: true, gain: 1 };

test("no range: volume follows gain", () => {
  assert.deepEqual(rangeStep({ ...base, on: false, t: 5, gain: 0.4 }), {
    advanced: false,
    action: "free",
    volume: 0.4,
  });
  assert.equal(rangeStep({ ...base, end: 10, t: 5 }).action, "free");
});

test("before the start: seek to the start", () => {
  const r = rangeStep({ ...base, t: 2 });
  assert.equal(r.action, "seek");
  assert.equal(r.seekTo, 10);
  assert.equal(rangeStep({ ...base, t: 9.8 }).action, "inside");
});

test("at the end: advance once, then do nothing", () => {
  const first = rangeStep({ ...base, t: 59.96 });
  assert.equal(first.action, "end");
  assert.equal(first.advanced, true);
  assert.equal(first.volume, 1);
  assert.equal(rangeStep({ ...base, t: 60, advanced: true }).action, "end-again");
});

test("jumping back re-arms the end latch", () => {
  assert.equal(rangeStep({ ...base, t: 20, advanced: true }).advanced, false);
});

test("fades at the start and end where the volume can be set", () => {
  assert.equal(rangeStep({ ...base, t: 10.25 }).volume, 0.5);
  assert.ok(Math.abs(rangeStep({ ...base, t: 59.5 }).volume! - 0.5) < 1e-9);
  assert.equal(rangeStep({ ...base, t: 30 }).volume, 1);
  assert.equal(rangeStep({ ...base, t: 10.25, gain: 0.5 }).volume, 0.25);
});

test("no fade without volume control", () => {
  assert.equal(rangeStep({ ...base, canFade: false, t: 10.25, gain: 0.7 }).volume, 0.7);
  // A range starting at 0 has no fade-in.
  assert.equal(rangeStep({ ...base, start: 0, t: 0.1 }).volume, 1);
});
