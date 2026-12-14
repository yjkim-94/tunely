import { test } from "node:test";
import assert from "node:assert/strict";
import { initialMarks } from "./backupInit.ts";

test("initialMarks marks every playlist and only YouTube-id songs", () => {
  const m = initialMarks(
    ["QfzmglQwSCk", "imported-file.mp3", "short", "dQw4w9WgXcQ"],
    ["pl-1", "pl-2"],
  );
  assert.deepEqual(m.t, { QfzmglQwSCk: "up", dQw4w9WgXcQ: "up" });
  assert.deepEqual(m.p, { "pl-1": "up", "pl-2": "up" });
});

test("initialMarks of an empty library is empty", () => {
  assert.deepEqual(initialMarks([], []), { t: {}, p: {} });
});

test("initialMarks rejects ids with extra characters", () => {
  assert.deepEqual(initialMarks(["QfzmglQwSCk!", "QfzmglQwSCkk"], []).t, {});
});
