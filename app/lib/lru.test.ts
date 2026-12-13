import test from "node:test";
import assert from "node:assert/strict";
import { Lru } from "./lru.ts";

test("evicts the least recently used entry and reports it", () => {
  const out: string[] = [];
  const c = new Lru<string, number>(2, (k) => out.push(k));
  c.set("a", 1);
  c.set("b", 2);
  c.get("a"); // a is now newer than b
  c.set("c", 3);
  assert.deepEqual(out, ["b"]);
  assert.equal(c.has("b"), false);
  assert.equal(c.get("a"), 1);
  assert.equal(c.size, 2);
});

test("replacing a value releases the old one, same value does not", () => {
  const out: number[] = [];
  const c = new Lru<string, number>(3, (_, v) => out.push(v));
  c.set("a", 1);
  c.set("a", 1);
  assert.deepEqual(out, []);
  c.set("a", 2);
  assert.deepEqual(out, [1]);
  assert.equal(c.size, 1);
});

test("delete releases and ignores unknown keys", () => {
  const out: number[] = [];
  const c = new Lru<string, number>(3, (_, v) => out.push(v));
  c.set("a", 1);
  c.delete("a");
  c.delete("zzz");
  assert.deepEqual(out, [1]);
  assert.equal(c.get("a"), undefined);
});
