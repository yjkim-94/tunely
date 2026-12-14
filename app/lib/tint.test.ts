import test from "node:test";
import assert from "node:assert/strict";
import { contrast, pickTint } from "./tint.ts";

const solid = (hex: string, n = 64) => {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Array.from({ length: n }, () => [...v, 255]).flat();
};
const mix = (a: number[], b: number[]) => [...a, ...b];

test("contrast of black and white is 21", () => assert.equal(Math.round(contrast("#000000", "#ffffff")), 21));
test("navy cover keeps its hue, white ink passes", () => {
  const t = pickTint(solid("#22305a"))!;
  assert.ok(contrast(t.bg, t.ink) >= 4.5);
  assert.equal(t.ink, "#ffffff");
  assert.ok(contrast(t.bg, t.ink2) >= 4.5);
  assert.ok(contrast(t.bg, t.accent) >= 3);
});
test("pale yellow cover is darkened until text passes", () => {
  const t = pickTint(solid("#fff3b0"))!;
  assert.ok(contrast(t.bg, t.ink) >= 4.5);
});
test("white, black and grey covers give null", () => {
  assert.equal(pickTint(solid("#ffffff")), null);
  assert.equal(pickTint(solid("#050505")), null);
  assert.equal(pickTint(solid("#808080")), null);
});
test("empty input gives null", () => assert.equal(pickTint([]), null));
test("dominant colour wins over a small accent", () => {
  const t = pickTint(mix(solid("#0f3d3e", 200), solid("#f4a259", 30)))!;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(t.bg.slice(i, i + 2), 16));
  assert.ok(g > r && b > r);
});
