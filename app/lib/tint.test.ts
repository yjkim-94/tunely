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

test("bg keeps a margin over 4.5:1 so text stays readable through glass", () => {
  for (const hex of ["#22305a", "#fff3b0", "#8ecae6", "#ff5d8f", "#0f3d3e"]) {
    const t = pickTint(solid(hex))!;
    assert.ok(contrast(t.bg, t.ink) >= 6, `${hex} → ${t.bg}`);
    assert.ok(contrast(t.bg, t.ink2) >= 5.4, `${hex} ink2`);
  }
});

test("outlined stamp/badge stays >= 4.5:1 on 94% glass over a white page", () => {
  const over = (hex: string, k: number) =>
    "#" +
    [1, 3, 5]
      .map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k + 255 * (1 - k)).toString(16).padStart(2, "0"))
      .join("");
  for (const hex of ["#22305a", "#fff3b0", "#8ecae6", "#ff5d8f", "#0f3d3e"]) {
    const t = pickTint(solid(hex))!;
    const panel = over(t.bg, 0.94);
    console.log(hex, "bg", t.bg, "opaque ink", contrast(t.bg, t.ink).toFixed(2), "glass ink", contrast(panel, t.ink).toFixed(2), "glass ink2 border", contrast(panel, t.ink2).toFixed(2));
    assert.ok(contrast(panel, t.ink) >= 4.5, `${hex} ink on glass`);
    assert.ok(contrast(panel, t.ink2) >= 3, `${hex} border on glass`);
  }
});
