import Dexie, { type Table } from "dexie";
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
  }
}
export const db = new MusicDB();
export async function setting<T>(key: string, fallback: T): Promise<T> {
  return ((await db.settings.get(key))?.value as T) ?? fallback;
}
export async function setSetting(key: string, value: unknown) {
  await db.settings.put({ key, value });
}
export const trackSize = (t: Track) => t.audio?.size ?? t.size ?? 0;
/** Seconds actually played: the trimmed range when set. */
export const trackRange = (t: Track | undefined, fullDuration?: number) => {
  const full = fullDuration || t?.duration || 0;
  const start = t?.trim ? Math.max(0, t.trim.start) : 0;
  const end = t?.trim ? Math.min(t.trim.end, full || t.trim.end) : full;
  return { start, end, length: Math.max(0, end - start), trimmed: !!t?.trim };
};
/** Playable audio. Chunked tracks are joined lazily; the parts stay file-backed. */
export async function trackAudio(t: Track): Promise<Blob> {
  if (t.audio) return t.audio;
  const parts = await db.parts.where("track").equals(t.id).sortBy("index");
  if (!parts.length || parts.length !== t.parts)
    throw new Error("음원 조각이 일부 없습니다. 다시 저장해 주세요.");
  return new Blob(
    parts.map((p) => p.blob),
    { type: "audio/mp4" },
  );
}
export async function removeTracks(ids: string[]) {
  await db.transaction(
    "rw",
    db.tracks,
    db.playlists,
    db.parts,
    db.plays,
    async () => {
      await db.tracks.bulkDelete(ids);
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
    if (await mine.clone().filter((p) => p.job !== job).count())
      await mine.delete();
  });
}
/** Startup cleanup: chunks of videos that are neither saved nor in the server queue (`keep`). */
export async function cleanOrphanParts(keep: Set<string>) {
  const ids = (await db.parts.orderBy("track").uniqueKeys()).map(String);
  const stale = ids.filter((id) => !keep.has(id));
  return dropOrphanParts(stale);
}
