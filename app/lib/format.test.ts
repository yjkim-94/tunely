import test from "node:test";
import assert from "node:assert/strict";
import { ago, bytes, compact, fmt } from "./format.ts";

test("fmt", () => {
  assert.equal(fmt(0), "0:00");
  assert.equal(fmt(65.9), "1:05");
  assert.equal(fmt(3600), "60:00");
  assert.equal(fmt(NaN), "0:00");
});
test("bytes", () => {
  assert.equal(bytes(5 * 1024 ** 2), "5.0 MB");
  assert.equal(bytes(1024 ** 3), "1024.0 MB");
  assert.equal(bytes(2.5 * 1024 ** 3), "2.5 GB");
});
test("compact", () => {
  assert.equal(compact(999), "999");
  assert.equal(compact(12345), "1.2만");
  assert.equal(compact(250000), "25만");
  assert.equal(compact(150000000), "1.5억");
});
test("ago", () => {
  const now = 1_700_000_000_000;
  const at = (days: number) => now / 1000 - days * 86400;
  assert.equal(ago(at(0.5), now), "오늘");
  assert.equal(ago(at(3), now), "3일 전");
  assert.equal(ago(at(14), now), "2주 전");
  assert.equal(ago(at(65), now), "2개월 전");
  assert.equal(ago(at(800), now), "2년 전");
});
