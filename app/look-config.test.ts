import { test } from "node:test";
import assert from "node:assert/strict";
import { validLook } from "./look-config.ts";

test("old 꾸미기 values are dropped, theme kept", () => {
  assert.deepEqual(
    validLook({ theme: "night", accent: "tomato", font: "jua", icons: "hand" }),
    { theme: "night" },
  );
});
test("bad input falls back to auto", () => {
  assert.deepEqual(validLook({ theme: "sepia" }), { theme: "auto" });
  assert.deepEqual(validLook(null), { theme: "auto" });
  assert.deepEqual(validLook("x"), { theme: "auto" });
});
