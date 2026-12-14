import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultDeviceName,
  initKey,
  isDeviceId,
  newDeviceId,
  recentlyActive,
  shouldAdopt,
} from "./device.ts";

const ID = "AAECAwQFBgcICQoLDA0ODw";
const DAY = 86400 * 1000;

test("isDeviceId accepts 22 url-safe chars and rejects the rest", () => {
  assert.equal(isDeviceId(ID), true);
  assert.equal(isDeviceId("legacy"), false);
  assert.equal(isDeviceId(ID.slice(1)), false);
  assert.equal(isDeviceId(ID.slice(1) + "+"), false);
  assert.equal(isDeviceId(null), false);
});

test("newDeviceId encodes 16 bytes as 22 base64url chars", () => {
  const id = newDeviceId((n) => Uint8Array.from({ length: n }, (_, i) => i));
  assert.equal(id, ID);
  assert.equal(isDeviceId(id), true);
  const hi = newDeviceId((n) => new Uint8Array(n).fill(255));
  assert.equal(hi, "_____________________w");
  assert.equal(isDeviceId(hi), true);
});

test("defaultDeviceName tells iPad from iPhone", () => {
  assert.equal(
    defaultDeviceName("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)", 5),
    "iPad",
  );
  assert.equal(
    defaultDeviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5),
    "iPad",
  );
  assert.equal(
    defaultDeviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0),
    "iPhone",
  );
  assert.equal(
    defaultDeviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", 5),
    "iPhone",
  );
});

test("recentlyActive is true within 7 days", () => {
  const now = Date.UTC(2026, 11, 14);
  assert.equal(
    recentlyActive(new Date(now - 6 * DAY).toISOString(), now),
    true,
  );
  assert.equal(
    recentlyActive(new Date(now - 8 * DAY).toISOString(), now),
    false,
  );
  assert.equal(recentlyActive(null, now), false);
  assert.equal(recentlyActive("not a date", now), false);
});

test("shouldAdopt only for an empty library and another real device", () => {
  assert.equal(shouldAdopt(ID, "B".repeat(22), 0), true);
  assert.equal(shouldAdopt("legacy", "B".repeat(22), 0), false);
  assert.equal(shouldAdopt(ID, ID, 0), false);
});

test("shouldAdopt is false when library not empty", () => {
  assert.equal(shouldAdopt(ID, "B".repeat(22), 3), false);
});

test("initial backup key is per device", () => {
  assert.notEqual(initKey(ID), initKey("B".repeat(22)));
  assert.equal(initKey(ID), "tunely-sync-init-v2:" + ID);
});
