import Dexie, { type Table } from "dexie";
import type { Tint } from "./lib/tint.ts";
export type Track = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  thumbnail?: string;
  art?: Blob;
  url?: string;
  /** Whole audio file. Absent for long tracks stored as `parts`. */
  audio?: Blob;
  /** Number of chunks in the parts table (long tracks only). */
  parts?: number;
  /** Total audio bytes for chunked tracks. */
  size?: number;
  /** "aac" when YouTube's AAC audio was kept as is; otherwise the codec converted from. */
  codec?: string;
  /** Listening range in seconds (DESIGN.md 구간 설정); absent = whole file. */
  trim?: { start: number; end: number };
  /** Loudness outline 0–100 for the trim editor (from the PC, or computed on the phone). */
  peaks?: number[];
  added: number;
};
/**
 * Everything the screens need about a song except the audio. Mutable fields (title, trim,
 * duration, peaks, art ...) live here, never in `tracks`: iOS Safari rewrites a record's audio
 * Blob whenever any field of that record is updated, which kills the playing Blob URL.
 * `tracks` is only written on receive (add) and explicit delete (removeTracks).
 */
export type Meta = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  thumbnail?: string;
  art?: Blob;
  url?: string;
  /** Number of chunks in the parts table (long tracks only). */
  parts?: number;
  /** Audio bytes (whole file or chunks). */
  size: number;
  codec?: string;
  trim?: { start: number; end: number };
  peaks?: number[];
  /** Cover colour (app/tint.ts). undefined = not sampled yet, null = tried, no usable colour. */
  tint?: Tint | null;
  added: number;
};
/** `job` ties a chunk to the server job it came from, so chunks of different uploads never mix (older chunks have none). */
export type Part = { track: string; index: number; blob: Blob; job?: string };
/** Play statistics live in their own table so `tracks` records (and their audio Blobs) are never rewritten. */
export type Play = { id: string; count: number; last: number };
export type Playlist = { id: string; name: string; tracks: string[] };
class MusicDB extends Dexie {
  tracks!: Table<Track, string>;
  playlists!: Table<Playlist, string>;
  settings!: Table<{ key: string; value: unknown }, string>;
  parts!: Table<Part, [string, number]>;
  plays!: Table<Play, string>;
  meta!: Table<Meta, string>;
  constructor() {
    // Keep the existing local database name to preserve previously saved music.
    super("soriham");
    this.version(1).stores({
      tracks: "id,title,artist,added",
      playlists: "id,name",
      settings: "key",
    });
    this.version(2).stores({ parts: "[track+index], track" });
    this.version(3).stores({ plays: "id" });
    // Only adds an empty table: no upgrade function, existing tables and indexes untouched.
    this.version(4).stores({ meta: "id" });
  }
}
export const db = new MusicDB();
export async function setting<T>(key: string, fallback: T): Promise<T> {
  return ((await db.settings.get(key))?.value as T) ?? fallback;
}
export async function setSetting(key: string, value: unknown) {
  await db.settings.put({ key, value });
}
export const trackSize = (t: Pick<Meta, "size">) => t.size || 0;
export { trackRange } from "./lib/range.ts";
/** Display record for a stored track (read-only copy of its fields, without the audio). */
export function toMeta(t: Track): Meta {
  return {
    id: t.id,
    title: t.title,
    artist: t.artist,
    duration: t.duration,
    thumbnail: t.thumbnail,
    art: t.art,
    url: t.url,
    parts: t.parts,
    size: t.audio?.size ?? t.size ?? 0,
    codec: t.codec,
    trim: t.trim,
    peaks: t.peaks,
    added: t.added,
  };
}
/** Playable audio, read from `tracks` only when needed. Chunked tracks are joined lazily. */
export async function trackAudio(id: string): Promise<Blob> {
  const t = await db.tracks.get(id);
  if (!t) throw new Error("곡을 찾을 수 없습니다.");
  if (t.audio) return t.audio;
  const parts = await db.parts.where("track").equals(id).sortBy("index");
  if (!parts.length || parts.length !== t.parts)
    throw new Error("음원 조각이 일부 없습니다. 다시 저장해 주세요.");
  return new Blob(
    parts.map((p) => p.blob),
    { type: "audio/mp4" },
  );
}
/** One song's display record: `meta`, else (not backfilled yet) a read-only copy of `tracks`. */
export async function getMeta(id: string): Promise<Meta | undefined> {
  const m = await db.meta.get(id);
  if (m) return m;
  const t = await db.tracks.get(id);
  return t ? toMeta(t) : undefined;
}
const NO_ROOM = "저장 공간이 부족해 저장하지 못했어요.";
const isHere = async (id: string) =>
  (await db.tracks.where(":id").equals(id).count()) > 0;
/**
 * Create `meta` records from `tracks` values, only where the song still exists and has no
 * record yet (checked in the same rw transaction: a deleted song is never resurrected and a
 * concurrent edit is never overwritten). `tracks` is only read.
 */
async function addMissingMeta(list: Meta[]) {
  await db.transaction("rw", db.tracks, db.meta, async () => {
    for (const m of list)
      if ((await isHere(m.id)) && !(await db.meta.get(m.id)))
        await db.meta.add(m);
  });
}
/**
 * Edit a song's display record (never `tracks`). A song not backfilled yet gets its record
 * first. Throws if nothing could be written, so callers never report a lost edit as saved.
 */
export async function updateMeta(id: string, changes: Partial<Meta>) {
  if (!(await isHere(id))) return;
  if (!(await db.meta.get(id))) {
    const t = await db.tracks.get(id);
    if (!t) return;
    const m = toMeta(t);
    try {
      await addMissingMeta([m]);
    } catch {
      // Maybe the cover copy does not fit: the song can still be edited without it.
      await addMissingMeta([{ ...m, art: undefined }]).catch(() => {});
    }
  }
  if (!(await db.meta.update(id, changes))) throw new Error(NO_ROOM);
}
const BACKFILL_CHUNK = 20;
let backfilling: Promise<void> = Promise.resolve();
/**
 * The library for the screens, from `meta`. Songs without a `meta` record (saved by an older
 * version) are shown at once from a read-only copy of their `tracks` values, and their `meta`
 * records are written in the background a few at a time (`tracks` is never written).
 * `meta.art` duplicates `tracks.art` after a backfill; that doubling of the small cover image
 * is accepted. `meta` records without a song are removed (safe: they hold no audio).
 */
export async function loadLibrary(): Promise<Meta[]> {
  const ids = (await db.tracks.toCollection().primaryKeys()).map(String);
  const have = await db.meta.bulkGet(ids);
  const out: Meta[] = [];
  const missing: string[] = [];
  ids.forEach((id, i) => {
    const m = have[i];
    if (m) out.push(m);
    else missing.push(id);
  });
  const made: Meta[] = [];
  for (let i = 0; i < missing.length; i += BACKFILL_CHUNK) {
    try {
      const rows = await db.tracks.bulkGet(
        missing.slice(i, i + BACKFILL_CHUNK),
      );
      for (const t of rows) if (t) made.push(toMeta(t));
    } catch {}
  }
  out.push(...made);
  if (made.length)
    backfilling = backfilling.then(async () => {
      for (let i = 0; i < made.length; i += BACKFILL_CHUNK)
        await addMissingMeta(made.slice(i, i + BACKFILL_CHUNK)).catch(() => {});
    });
  const known = new Set(ids);
  const stray = (await db.meta.toCollection().primaryKeys())
    .map(String)
    .filter((id) => !known.has(id));
  if (stray.length)
    // Re-checked inside the transaction: a song received meanwhile keeps its meta.
    void db
      .transaction("rw", db.tracks, db.meta, async () => {
        for (const id of stray)
          if (!(await isHere(id))) await db.meta.delete(id);
      })
      .catch(() => {});
  return out;
}
export async function removeTracks(ids: string[]) {
  await db.transaction(
    "rw",
    db.tracks,
    db.playlists,
    db.parts,
    db.plays,
    db.meta,
    async () => {
      await db.tracks.bulkDelete(ids);
      await db.meta.bulkDelete(ids);
      await db.plays.bulkDelete(ids);
      await db.parts.where("track").anyOf(ids).delete();
      await db.playlists.toCollection().modify((p) => {
        p.tracks = p.tracks.filter((id) => !ids.includes(id));
      });
    },
  );
}

/**
 * Delete the chunks of videos that have no `tracks` record. The check happens inside the same
 * rw transaction as the delete; if reading `tracks` fails nothing is deleted. A saved song's
 * chunks are never touched. Returns the video ids whose chunks were removed.
 */
export async function dropOrphanParts(videoIds: string[]): Promise<string[]> {
  if (!videoIds.length) return [];
  return db.transaction("rw", db.tracks, db.parts, async () => {
    const dropped: string[] = [];
    for (const id of videoIds) {
      if (await db.tracks.get(id)) continue;
      await db.parts.where("track").equals(id).delete();
      dropped.push(id);
    }
    return dropped;
  });
}
/**
 * Before receiving a long file: chunks left by another job (or by an older app version, which
 * stored no `job`) are removed, but only while the song itself is not saved (checked in the same
 * transaction). Chunks of this job stay so an interrupted download can continue.
 */
export async function resetStaleParts(videoId: string, job: string) {
  await db.transaction("rw", db.tracks, db.parts, async () => {
    if (await db.tracks.get(videoId)) return;
    const mine = db.parts.where("track").equals(videoId);
    if (
      await mine
        .clone()
        .filter((p) => p.job !== job)
        .count()
    )
      await mine.delete();
  });
}
/** Startup cleanup: chunks of videos that are neither saved nor in the server queue (`keep`). */
export async function cleanOrphanParts(keep: Set<string>) {
  const ids = (await db.parts.orderBy("track").uniqueKeys()).map(String);
  const stale = ids.filter((id) => !keep.has(id));
  return dropOrphanParts(stale);
}
