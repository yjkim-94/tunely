/**
 * Text-only library backup to the server (titles, artists, playlists; never audio).
 *
 * Dexie hooks record which tracks/playlists changed in a small "dirty" list kept in
 * localStorage, so edits made offline or right before the app is closed are not lost.
 * `flushLibrary()` sends the current state of those items and clears them on success.
 */
import { db, toMeta, type Meta } from "./db";
import { deviceId } from "./device";
import { initKey } from "./lib/device";
import { initialMarks, VIDEO } from "./lib/backupInit";
import {
  bumpSeq,
  decideSync,
  stillSent,
  splitBatches,
  touchesBackup,
} from "./lib/syncRules";

type Op = "up" | "del";
type Dirty = { t: Record<string, Op>; p: Record<string, Op> };
export type SyncBody = {
  tracks: {
    video_id: string;
    title: string;
    artist: string;
    duration: number;
    codec: string | null;
    trim_start: number | null;
    trim_end: number | null;
  }[];
  delete_tracks: string[];
  playlists: { id: string; name: string; tracks: string[] }[];
  delete_playlists: string[];
};

const TRACKS_PER_BATCH = 500;
const LISTS_PER_BATCH = 100;
const BATCH_BYTES = 400_000;
// Only title, artist, codec and trim are backed up (see lib/syncRules). Changes to peaks, art
// and the measured duration are intentionally ignored: duration is re-measured on the phone and
// restored songs get theirs from YouTube, so it never needs its own backup trigger.
const DIRTY = "tunely-sync-dirty";
const LAST = "tunely-sync-at";

function load(): Dirty {
  try {
    const d = JSON.parse(localStorage.getItem(DIRTY) || "");
    if (d && d.t && d.p) return d;
  } catch {}
  return { t: {}, p: {} };
}
function save(d: Dirty) {
  try {
    localStorage.setItem(DIRTY, JSON.stringify(d));
  } catch {}
}

let poster: ((body: SyncBody) => Promise<unknown>) | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let flushing = false;
const idleWaiters: (() => void)[] = [];
let lastError: number | undefined;
const listeners = new Set<() => void>();

function changed() {
  listeners.forEach((fn) => fn());
  clearTimeout(timer);
  timer = setTimeout(() => void flushLibrary(), 1500);
}
// Change counter per entry (memory only; the stored dirty format stays plain "up"/"del").
// A re-mark with the same op during a flush bumps it, so that entry is not cleared unsent.
const seq: Record<string, number> = {};
function mark(kind: "t" | "p", id: string, op: Op) {
  if (kind === "t" && !VIDEO.test(id)) return;
  bumpSeq(seq, kind + ":" + id);
  const d = load();
  d[kind][id] = op;
  save(d);
  changed();
}

let hooked = false;
export function installSyncHooks() {
  if (hooked) return;
  hooked = true;
  // "up" follows the editable `meta` table; `tracks` is never updated, only deleted.
  db.meta.hook("creating", (_pk, obj) => mark("t", obj.id, "up"));
  db.meta.hook("updating", (mods, pk) => {
    if (touchesBackup(mods as object)) mark("t", String(pk), "up");
  });
  db.tracks.hook("deleting", (pk) => mark("t", String(pk), "del"));
  db.playlists.hook("creating", (_pk, obj) => mark("p", obj.id, "up"));
  db.playlists.hook("updating", (_mods, pk) => mark("p", String(pk), "up"));
  db.playlists.hook("deleting", (pk) => mark("p", String(pk), "del"));
}

export function setSyncPoster(fn: (body: SyncBody) => Promise<unknown>) {
  poster = fn;
}
export function onSyncChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
/** Resolves when no flush is running (immediately if none is). */
// While a device id is being adopted no batch may start: it would be sent under the old id.
let paused = false;
export function pauseSync() {
  paused = true;
}
export function resumeSync() {
  paused = false;
}
export function whenIdle(): Promise<void> {
  return flushing
    ? new Promise((resolve) => idleWaiters.push(resolve))
    : Promise.resolve();
}
export function syncStatus() {
  const d = load();
  let at = 0;
  try {
    at = Number(localStorage.getItem(LAST) || 0);
  } catch {}
  return {
    pending: Object.keys(d.t).length + Object.keys(d.p).length,
    lastSync: at,
    /** HTTP status of the last rejected send (e.g. 413/422: the server refuses this data). */
    error: lastError,
  };
}

/** First run after this feature ships: back up everything already on the phone. */
export async function initialBackup() {
  const init = initKey(deviceId());
  try {
    if (localStorage.getItem(init)) return;
  } catch {
    return;
  }
  const d = load();
  const marks = initialMarks(
    (await db.tracks.toCollection().primaryKeys()).map(String),
    (await db.playlists.toCollection().primaryKeys()).map(String),
  );
  Object.assign(d.t, marks.t);
  Object.assign(d.p, marks.p);
  save(d);
  try {
    localStorage.setItem(init, "1");
  } catch {}
  changed();
}

/**
 * After adopting another device's id: nothing local is pending, the new id counts as already
 * backed up (its library is restored from the server), and "last synced" starts over.
 * Call after `setDeviceId`.
 */
export function resetForAdopt() {
  for (const k of Object.keys(seq)) delete seq[k];
  try {
    localStorage.removeItem(DIRTY);
    localStorage.setItem(initKey(deviceId()), "1");
    localStorage.removeItem(LAST);
  } catch {}
  listeners.forEach((fn) => fn());
}

const toRow = (id: string, t: Meta) => ({
  video_id: id,
  title: t.title.slice(0, 300),
  artist: t.artist.slice(0, 200),
  duration: Math.max(0, Math.min(86400, Math.round(t.duration || 0))),
  codec: t.codec?.slice(0, 20) ?? null,
  trim_start: t.trim ? Math.round(t.trim.start * 10) / 10 : null,
  trim_end: t.trim ? Math.round(t.trim.end * 10) / 10 : null,
});

type Row = SyncBody["tracks"][number];
type Unit =
  | { t: string; row: Row }
  | { t: string; del: true }
  | { p: string; list: SyncBody["playlists"][number] }
  | { p: string; del: true };

export async function flushLibrary() {
  if (paused || flushing || !poster || !navigator.onLine) return;
  const snapshot = load();
  const seen = { ...seq };
  const tIds = Object.keys(snapshot.t);
  const pIds = Object.keys(snapshot.p);
  if (!tIds.length && !pIds.length) return;
  flushing = true;
  let failed = false;
  try {
    const units: Unit[] = [];
    // "up" for an item that is not here (e.g. an aborted receive) sends nothing at all.
    const dropT: string[] = [],
      dropP: string[] = [];
    // Whether a song is on this phone decides "up" vs "del": a song that is here is never
    // un-backed-up, and a deleted one is never re-added by a late "up".
    const present = new Set(
      (await db.tracks.where(":id").anyOf(tIds).primaryKeys()).map(String),
    );
    const metas = await db.meta.bulkGet(tIds);
    for (let i = 0; i < tIds.length; i++) {
      const id = tIds[i];
      const act = decideSync(snapshot.t[id], present.has(id));
      if (act === "drop") {
        dropT.push(id);
        continue;
      }
      if (act === "del") {
        units.push({ t: id, del: true });
        continue;
      }
      let m: Meta | undefined = metas[i];
      if (!m) {
        const t = await db.tracks.get(id);
        if (t) m = toMeta(t);
      }
      if (m) units.push({ t: id, row: toRow(id, m) });
    }
    for (const id of pIds) {
      const p = await db.playlists.get(id);
      const act = decideSync(snapshot.p[id], !!p);
      if (act === "drop") dropP.push(id);
      else if (act === "del") units.push({ p: id, del: true });
      else if (p)
        units.push({
          p: id,
          list: { id, name: p.name.slice(0, 100), tracks: p.tracks },
        });
    }
    if (dropT.length || dropP.length) {
      const now = load();
      for (const id of dropT)
        if (
          stillSent(now.t[id], snapshot.t[id], seq["t:" + id], seen["t:" + id])
        )
          delete now.t[id];
      for (const id of dropP)
        if (
          stillSent(now.p[id], snapshot.p[id], seq["p:" + id], seen["p:" + id])
        )
          delete now.p[id];
      save(now);
    }
    const songs = units.filter((u) => "t" in u);
    const lists = units.filter((u) => "p" in u);
    const batches = [
      ...splitBatches(songs, TRACKS_PER_BATCH, BATCH_BYTES),
      ...splitBatches(lists, LISTS_PER_BATCH, BATCH_BYTES),
    ];
    // A batch the server refuses (413/422) stays dirty; the following batches still go out.
    let rejected: number | undefined;
    for (const batch of batches) {
      const body: SyncBody = {
        tracks: [],
        delete_tracks: [],
        playlists: [],
        delete_playlists: [],
      };
      const t: string[] = [],
        p: string[] = [];
      for (const u of batch) {
        if ("t" in u) {
          t.push(u.t);
          if ("del" in u) body.delete_tracks.push(u.t);
          else body.tracks.push(u.row);
        } else {
          p.push(u.p);
          if ("del" in u) body.delete_playlists.push(u.p);
          else body.playlists.push(u.list);
        }
      }
      try {
        await poster(body);
      } catch (e) {
        const status = (e as { status?: number } | null)?.status;
        failed = true;
        if (status === 413 || status === 422) {
          rejected = status;
          continue;
        }
        throw e;
      }
      // Only the batch that went through leaves the dirty list; keep what changed meanwhile.
      const now = load();
      for (const id of t)
        if (
          stillSent(now.t[id], snapshot.t[id], seq["t:" + id], seen["t:" + id])
        )
          delete now.t[id];
      for (const id of p)
        if (
          stillSent(now.p[id], snapshot.p[id], seq["p:" + id], seen["p:" + id])
        )
          delete now.p[id];
      save(now);
    }
    if (rejected) lastError = rejected;
    else if (!failed) {
      lastError = undefined;
      try {
        localStorage.setItem(LAST, String(Date.now()));
      } catch {}
    }
  } catch {
    // Offline or server error: unsent batches stay in the dirty list and are retried later.
  } finally {
    flushing = false;
    idleWaiters.splice(0).forEach((resolve) => resolve());
    listeners.forEach((fn) => fn());
  }
}
