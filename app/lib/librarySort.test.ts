import test from "node:test";
import assert from "node:assert/strict";
import { artistGroups, sortTracks } from "./librarySort.ts";

const t = (id: string, title: string, artist: string, added: number) => ({ id, title, artist, added });
const lib = () => [
  t("1", "나비", "B", 1),
  t("2", "가을", "A", 3),
  t("3", "다람쥐", "A", 2),
];
const ids = (l: { id: string }[]) => l.map((x) => x.id);

test("new / old", () => {
  assert.deepEqual(ids(sortTracks(lib(), "new", {})), ["2", "3", "1"]);
  assert.deepEqual(ids(sortTracks(lib(), "old", {})), ["1", "3", "2"]);
});
test("title uses Korean collation", () => {
  assert.deepEqual(ids(sortTracks(lib(), "title", {})), ["2", "1", "3"]);
});
test("artist then title", () => {
  assert.deepEqual(ids(sortTracks(lib(), "artist", {})), ["2", "3", "1"]);
});
test("most / recent fall back to newest", () => {
  const plays = { "1": { count: 5, last: 10 }, "3": { count: 5, last: 20 } };
  assert.deepEqual(ids(sortTracks(lib(), "most", plays)), ["3", "1", "2"]);
  assert.deepEqual(ids(sortTracks(lib(), "recent", plays)), ["3", "1", "2"]);
  assert.deepEqual(ids(sortTracks(lib(), "most", {})), ["2", "3", "1"]);
});
test("a playlist keeps its own order", () => {
  assert.deepEqual(ids(sortTracks(lib(), "title", {}, ["3", "1", "2"])), ["3", "1", "2"]);
});
test("unknown sort means newest first", () => {
  assert.deepEqual(ids(sortTracks(lib(), "zzz", {})), ["2", "3", "1"]);
});
test("artistGroups blocks consecutive artists with offsets", () => {
  const g = artistGroups(sortTracks(lib(), "artist", {}));
  assert.deepEqual(
    g.map((x) => [x.artist, x.items.length, x.offset]),
    [["A", 2, 0], ["B", 1, 2]],
  );
});
