"use client";
import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import {
  Music2,
  Search,
  Library,
  ListMusic,
  Settings,
  Plus,
  ArrowDownToLine,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  X,
  Check,
  Trash2,
  ChevronUp,
  ChevronDown,
  Headphones,
  WifiOff,
  HardDrive,
  LogOut,
  LoaderCircle,
  MoreHorizontal,
  RotateCcw,
  RotateCw,
  GripVertical,
} from "./icons";
import { THEMES, applyLook, getLook, setLook, useLook } from "./look";
import {
  cleanOrphanParts,
  db,
  dropOrphanParts,
  removeTracks,
  resetStaleParts,
  setting,
  setSetting,
  trackAudio,
  trackRange,
  trackSize,
  type Track,
  type Meta,
  getMeta,
  updateMeta,
  loadLibrary,
  type Playlist,
  type Play as PlayStat,
} from "./db";
import { ago, bytes, compact, fmt } from "./lib/format.ts";
import {
  artistGroups as groupByArtist,
  SORTS,
  sortTracks,
} from "./lib/librarySort.ts";
import {
  insertIds,
  prefetchNextId,
  pickNext,
  restoreQueue,
  restoreRemoved,
  reshuffleOrder,
  shuffleOff,
  shuffleOn,
  shuffled,
  sleepNext,
  startQueue,
} from "./lib/queue.ts";
import { rangeStep } from "./lib/range.ts";
import {
  flushLibrary,
  initialBackup,
  installSyncHooks,
  pauseSync,
  resetForAdopt,
  resumeSync,
  whenIdle,
  onSyncChange,
  setSyncPoster,
  syncStatus,
} from "./sync";
import { Cover } from "./cover";
import { flushPlaylog, INSTANCE, plog, setPlaylogPoster } from "./playlog";
import { TrimSheet } from "./trim";
import { SeekBar, preciseTime, useAudioPosition } from "./seekbar";
import { PullToRefresh } from "./pull";
import { PlayerControls } from "./controls";
import { TrackRow, TrackCard } from "./trackrow";
import { useReorder } from "./reorder";
import {
  deviceId,
  deviceName,
  nameAsked as nameWasAsked,
  setDeviceId,
  setDeviceName,
  setNameAsked,
} from "./device";
import {
  defaultDeviceName,
  formatCode,
  normalizeCode,
  recentlyActive,
  shouldAdopt,
  type RestoreKind,
} from "./lib/device";
import { sampleTint, tintStyle, useTint } from "./tint";

if (typeof window !== "undefined") installSyncHooks();
/** This device's backup summary and the pre-device backup, as GET /api/devices returns them. */
type DeviceList = {
  device: {
    name: string;
    code: string;
    tracks: number;
    playlists: number;
    last_seen: string | null;
  } | null;
  legacy: { tracks: number; playlists: number } | null;
};
type RestoreSource = {
  kind: RestoreKind;
  label: string;
  /** Normalized recovery code of a device found by code. */
  code?: string;
  last_seen: string | null;
};
const LEGACY_LABEL = "기기 구분 전 백업";
const counts = (d: { tracks: number; playlists: number }) =>
  `곡 ${d.tracks} · 재생목록 ${d.playlists}`;
const deviceDetail = (d: {
  tracks: number;
  playlists: number;
  last_seen?: string | null;
}) =>
  [
    counts(d),
    d.last_seen
      ? "마지막 사용 " + new Date(d.last_seen).toLocaleDateString("ko-KR")
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
type LibTrack = {
  video_id: string;
  title: string;
  artist: string;
  duration: number;
  codec?: string | null;
  trim_start?: number | null;
  trim_end?: number | null;
};
type LibPlaylist = { id: string; name: string; tracks: string[] };
type PushState = "unsupported" | "off" | "on" | "denied" | "busy";
const pushSupported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;
const b64ToBytes = (b64: string) => {
  const s = atob(
    (b64 + "=".repeat((4 - (b64.length % 4)) % 4))
      .replace(/-/g, "+")
      .replace(/_/g, "/"),
  );
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
// navigator.serviceWorker.ready never settles without a registered worker (e.g. dev).
const swReady = () =>
  Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error("앱을 홈 화면에서 다시 열어 주세요.")),
        5000,
      ),
    ),
  ]);

type Result = Omit<Track, "audio" | "added"> & {
  views?: number | null;
  published?: number | null;
};
type SearchSort = "relevance" | "date" | "views";
const sorts: [SearchSort, string][] = [
  ["relevance", "관련도"],
  ["date", "최신순"],
  ["views", "조회수순"],
];
const resultMeta = (t: Result) =>
  [
    t.views != null && `조회수 ${compact(t.views)}${t.views < 1e4 ? "회" : ""}`,
    t.published && ago(t.published),
  ]
    .filter(Boolean)
    .join(" · ");
type Job = {
  id: string;
  video_id: string;
  title: string;
  artist: string;
  duration: number;
  thumbnail?: string;
  status: "queued" | "processing" | "ready" | "failed";
  progress?: number | null;
  stage?: string | null;
  error?: string | null;
  size?: number | null;
  source_codec?: string | null;
  audio_urls?: string[];
  cover_url?: string;
  receiving?: boolean;
  receivePercent?: number;
  receiveError?: string;
  /** Set by the server when the file PC sent can no longer be signed (nothing to receive). */
  transfer_error?: string | null;
  peaks?: number[] | null;
};
const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID || "dev";
const VERSION = `v0.1.0 · ${BUILD_ID}`;
const QUOTA_TEXT =
  "기기 저장 공간이 부족해요. 공간을 비운 뒤 재시도를 눌러 주세요.";
const isQuota = (e: unknown) => {
  const x = e as { name?: string; inner?: { name?: string } } | null;
  return (
    x?.name === "QuotaExceededError" ||
    x?.inner?.name === "QuotaExceededError" ||
    (e instanceof Error && e.message === QUOTA_TEXT)
  );
};
/** Receive retries: 1 min, 5 min, then every 15 min. */
const RETRY_WAIT = [60_000, 300_000, 900_000];
type RestoreMeta = Record<
  string,
  {
    title: string;
    artist: string;
    trim_start: number | null;
    trim_end: number | null;
  }
>;
// Settings read-modify-write goes through one queue so two updates never overwrite each other.
let restoreMetaQueue: Promise<unknown> = Promise.resolve();
const updateRestoreMeta = (fn: (m: RestoreMeta) => void) =>
  (restoreMetaQueue = restoreMetaQueue
    .catch(() => {})
    .then(async () => {
      const m = await setting<RestoreMeta>("restore-meta", {});
      fn(m);
      await setSetting("restore-meta", m);
    }));
const sameJob = (a: Job, b: Job) => {
  const ka = Object.keys(a) as (keyof Job)[];
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => {
    const x = a[k],
      y = b[k];
    return Array.isArray(x) && Array.isArray(y)
      ? x.length === y.length && x.every((v, i) => v === y[i])
      : x === y;
  });
};
type Saved = {
  id?: string;
  position: number;
  queue: string[];
  /** Order before shuffling; absent in values saved by older versions. */
  base?: string[];
  shuffle: boolean;
  repeat: "off" | "all" | "one";
  speed: number;
};
const emptySaved: Saved = {
  position: 0,
  queue: [],
  base: [],
  shuffle: false,
  repeat: "off",
  speed: 1,
};
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "작업 중 오류가 발생했습니다.";
type Notice = { text: string; action?: { label: string; run: () => void } };
type Sleep = { mode: "time"; min: number; endAt: number } | { mode: "track" };
const SLEEP_OPTIONS: [string, string][] = [
  ["off", "끄기"],
  ["15", "15분"],
  ["30", "30분"],
  ["45", "45분"],
  ["60", "1시간"],
  ["track", "이 곡 끝나면"],
];
const SEARCH_HISTORY_MAX = 10;
const CUT_TEXT = "연결이 끊겨 받지 못했어요. 잠시 후 다시 시도해요.";
async function api(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  method?: string,
) {
  const r = await fetch("/api/" + path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    headers:
      body === undefined
        ? { "X-App-Version": BUILD_ID, "X-Device-Id": deviceId() }
        : {
            "Content-Type": "application/json",
            "X-App-Version": BUILD_ID,
            "X-Device-Id": deviceId(),
          },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(12000),
  });
  if (!r.ok) {
    const e = await r
      .json()
      .catch(() => ({ detail: "서버에 연결할 수 없습니다." }));
    throw Object.assign(
      new Error(
        typeof e.detail === "string" ? e.detail : `요청 실패 (${r.status})`,
      ),
      { status: r.status },
    );
  }
  return r;
}
function canonicalClient(raw: string) {
  const u = new URL(raw);
  let id = "";
  if (u.hostname === "youtu.be") id = u.pathname.slice(1);
  else if (
    [
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "music.youtube.com",
    ].includes(u.hostname)
  )
    id =
      u.pathname === "/watch"
        ? u.searchParams.get("v") || ""
        : u.pathname.split("/")[2];
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !id ||
    !/^[\w-]{11}$/.test(id)
  )
    throw new Error("올바른 YouTube 영상 URL을 입력해 주세요.");
  return { id, url: "https://www.youtube.com/watch?v=" + id };
}
const sameMeta = (a: Meta, b: Meta) =>
  a === b ||
  (a.title === b.title &&
    a.artist === b.artist &&
    a.duration === b.duration &&
    a.trim?.start === b.trim?.start &&
    a.trim?.end === b.trim?.end &&
    a.art?.size === b.art?.size &&
    a.art?.type === b.art?.type &&
    a.thumbnail === b.thumbnail);
/** Songs up to this size are prefetched into memory (iOS reads Blob files slowly in the background). */
/**
 * Lock-screen play/pause state, set straight from the active element's events: at a handoff
 * the old element's pause and the new one's play can land in one React render, so `playing`
 * never changes and iOS kept showing the paused state of the old element.
 */
function setNowPlaying(state: MediaSessionPlaybackState) {
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = state;
}
const MEM_MAX = 40 * 1024 * 1024;
/** Copy a stored Blob into memory; undefined when too big or the copy failed (use the original then). */
async function toMemory(blob: Blob): Promise<Blob | undefined> {
  if (blob.size > MEM_MAX) return undefined;
  try {
    return new Blob([await blob.arrayBuffer()], {
      type: blob.type || "audio/mp4",
    });
  } catch {
    return undefined;
  }
}
/** Playable audio for `id`, as an in-memory copy when small enough. */
async function loadPlayable(id: string) {
  const blob = await trackAudio(id);
  const mem = await toMemory(blob);
  return { blob: mem ?? blob, mem: !!mem };
}
function RemainingTime({ audio, end, following, speed }: {
  audio: React.RefObject<HTMLAudioElement | null>;
  end: number;
  following: number;
  speed: number;
}) {
  const [position] = useAudioPosition(audio);
  const seconds = Math.max(0, end - position) + following;
  return <span>남은 시간 {fmt(seconds / speed)}</span>;
}

export default function Home() {
  const [initPhase, setInitPhase] = useState("저장소를 확인하고 있어요"),
    [ready, setReady] = useState(false),
    [auth, setAuth] = useState(false),
    [expires, setExpires] = useState(0),
    [password, setPassword] = useState(""),
    [loginBusy, setLoginBusy] = useState(false);
  const [tab, setTab] = useState("library"),
    [tracks, setTracks] = useState<Meta[]>([]),
    [lists, setLists] = useState<Playlist[]>([]),
    [activeList, setActiveList] = useState<string>(),
    [filter, setFilter] = useState(""),
    [sort, setSortState] = useState("new"),
    [libraryView, setLibraryViewState] = useState<"list" | "grid">("list"),
    [plays, setPlays] = useState<Record<string, PlayStat>>({}),
    [listEdit, setListEdit] = useState<{ id: string; name: string } | null>(
      null,
    ),
    [history, setHistory] = useState<string[]>([]);
  const [query, setQuery] = useState(""),
    [results, setResults] = useState<Result[]>([]),
    [searched, setSearched] = useState(false),
    [searching, setSearching] = useState(false),
    [searchSort, setSearchSort] = useState<SearchSort>("relevance"),
    [searchLimit, setSearchLimit] = useState(20),
    [lastQuery, setLastQuery] = useState(""),
    [loadingMore, setLoadingMore] = useState(false),
    [picked, setPicked] = useState<string[]>([]),
    [selectMode, setSelectMode] = useState(false),
    [jobs, setJobs] = useState<Job[]>([]),
    [agentOnline, setAgentOnline] = useState<boolean>(),
    [jobsOkAt, setJobsOkAt] = useState(0),
    [jobsDown, setJobsDown] = useState(false),
    [updateReady, setUpdateReady] = useState(false),
    [syncInfo, setSyncInfo] = useState<ReturnType<typeof syncStatus>>({
      pending: 0,
      lastSync: 0,
      error: undefined,
    }),
    [restore, setRestore] = useState<{
      tracks: LibTrack[];
      playlists: LibPlaylist[];
      total: number;
      source: RestoreSource;
    } | null>(null),
    [devices, setDevices] = useState<DeviceList | null>(null),
    [devicePicker, setDevicePicker] = useState<{
      code: string;
      error: string;
    } | null>(null),
    [deviceWarn, setDeviceWarn] = useState<RestoreSource | null>(null),
    [legacyDelete, setLegacyDelete] = useState(false),
    [nameSheet, setNameSheet] = useState<{
      value: string;
      first: boolean;
    } | null>(null),
    [restorePicks, setRestorePicks] = useState<string[]>([]),
    [restoreBusy, setRestoreBusy] = useState(false),
    [pushState, setPushState] = useState<PushState>();
  const look = useLook();
  const [libraryMode, setLibraryMode] = useState("all");
  const [favorites, setFavorites] = useState<string[]>([]);
  const [queueSelection, setQueueSelection] = useState<string[] | null>(null);
  const [listSeed, setListSeed] = useState<string[]>([]);
  const [trimFor, setTrimFor] = useState<Meta>();
  const preview = useRef<{ start: number; end: number; loop: boolean } | null>(null);
  const [untrimmed, setUntrimmed] = useState<string>();

  // iOS Safari keeps media volume read-only, so fades only work elsewhere.
  const [canFade, setCanFade] = useState(true);
  useEffect(() => {
    canFadeRef.current = canFade;
  }, [canFade]);
  useEffect(() => {
    const probe = new Audio();
    probe.volume = 0.5;
    setCanFade(Math.abs(probe.volume - 0.5) < 0.01);
  }, []);
  useEffect(() => {
    // Re-apply once on mount so the status-bar colour matches (the inline script ran earlier).
    applyLook(getLook());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Titles/artists from the backup win over YouTube's when a track is restored.
  const serverMeta = useRef(new Map<string, LibTrack>());
  const [selected, setSelected] = useState<string[]>([]),
    [selectionMode, setSelectionMode] = useState(false),
    [notice, setNoticeState] = useState<Notice | null>(null),
    [offline, setOffline] = useState(false),
    [persistent, setPersistent] = useState<boolean>(),
    [persistRefused, setPersistRefused] = useState(false),
    [standalone, setStandalone] = useState(true),
    [hintsClosed, setHintsClosed] = useState<{
      install?: boolean;
      persist?: boolean;
    }>({}),
    [storage, setStorage] = useState({ usage: 0, quota: 0 });
  const [current, setCurrent] = useState<Meta>(),
    [playing, setPlaying] = useState(false),
    [duration, setDuration] = useState(0),
    [queue, setQueueState] = useState<string[]>([]),
    [baseQueue, setBaseState] = useState<string[]>([]),
    [shuffle, setShuffleState] = useState(false),
    [sleep, setSleepState] = useState<Sleep | null>(null),
    [, setSleepTick] = useState(0),
    [repeat, setRepeat] = useState<Saved["repeat"]>("off"),
    [speed, setSpeed] = useState(1),
    [expanded, setExpanded] = useState(false),
    [edit, setEdit] = useState<Meta>(),
    [listName, setListName] = useState(""),
    [listDialog, setListDialog] = useState(false),
    [addToList, setAddToList] = useState<string[] | null>(null),
    [pickFor, setPickFor] = useState<string | null>(null),
    [picks, setPicks] = useState<string[]>([]),
    [pickFilter, setPickFilter] = useState(""),
    [health, setHealth] = useState("");
  /** A plain string shows a toast; an object may carry one action button (e.g. 되돌리기). */
  useEffect(() => setUntrimmed(undefined), [current?.id]);
  const setNotice = useCallback((n: string | Notice) => {
    setNoticeState(typeof n === "string" ? (n ? { text: n } : null) : n);
  }, []);
  // Source of truth for the play order: `queue` is the order actually played (shuffled when
  // shuffle is on), `base` the order before shuffling. State mirrors them for rendering/saving.
  const queueRef = useRef<string[]>([]),
    baseRef = useRef<string[]>([]),
    shuffleRef = useRef(false),
    sleepRef = useRef<Sleep | null>(null),
    pendingDelete = useRef(new Set<string>()),
    committingDelete = useRef(new Set<string>()),
    pendingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    playAcc = useRef({ id: "", secs: 0, last: -1, counted: false });
  const applyQueue = useCallback((q: string[], base?: string[]) => {
    const uq = [...new Set(q)];
    // With shuffle off the base order is the queue itself.
    const ub = shuffleRef.current ? [...new Set(base ?? baseRef.current)] : uq;
    queueRef.current = uq;
    baseRef.current = ub;
    setQueueState(uq);
    setBaseState(ub);
  }, []);
  const setShuffle = useCallback((on: boolean) => {
    shuffleRef.current = on;
    setShuffleState(on);
  }, []);
  const setSleep = useCallback((v: Sleep | null) => {
    sleepRef.current = v;
    setSleepState(v);
  }, []);
  const changeView = (v: "list" | "grid") => {
    setLibraryViewState(v);
    void setSetting("library-view", v);
  };
  const changeSort = (v: string) => {
    setSortState(v);
    void setSetting("library-sort", v);
  };
  // Two <audio> elements: `audio` is the active one, the other (spare) holds the next song,
  // loaded ahead, so the song change at a track end needs no new load (see handOff).
  const audio = useRef<HTMLAudioElement | null>(null),
    elA = useRef<HTMLAudioElement | null>(null),
    elB = useRef<HTMLAudioElement | null>(null),
    spareFor = useRef<{ id: string; url: string; retried?: boolean } | undefined>(undefined),
    blobUrl = useRef<string | undefined>(undefined),
    abort = useRef<AbortController | undefined>(undefined),
    searchAbort = useRef<AbortController | undefined>(undefined),
    receivingRef = useRef(new Set<string>()),
    savedRef = useRef<Saved>(emptySaved),
    seekRef = useRef<number | null>(null),
    lastSave = useRef(0),
    playerRestored = useRef(false),
    // Playback position for saving. Not state: a time update must not re-render Home;
    // <SeekBar> and <TrimSheet> read the audio element themselves.
    posRef = useRef(0);
  // Position listeners must reattach when the active element changes.
  const [positionAudio, setPositionAudio] = useState(elA);
  /** Remember the position of the current song (saved to "player-pos" by persistPos). */
  const notePos = (p: number) => {
    posRef.current = p;
    savedRef.current = { ...savedRef.current, position: p };
  };
  /** What the seek bar shows while no source is loaded yet (restored or just switched song). */
  const idlePos = () => posRef.current;
  const refresh = useCallback(async () => {
    // Songs waiting for a 되돌리기 are hidden at once but only removed from the DB later.
    setTracks(
      (await loadLibrary()).filter(
        (t) =>
          !pendingDelete.current.has(t.id) &&
          !committingDelete.current.has(t.id),
      ),
    );
    setLists(await db.playlists.toArray());
    setPlays(
      Object.fromEntries((await db.plays.toArray()).map((p) => [p.id, p])),
    );
    void navigator.storage
      ?.estimate?.()
      .then((e) => setStorage({ usage: e.usage || 0, quota: e.quota || 0 }))
      .catch(() => {});
  }, []);
  /** After a meta write iOS has rewritten the record's Blobs: give the player a live copy. */
  const syncCurrent = useCallback(async (id: string) => {
    const m = await getMeta(id).catch(() => undefined);
    if (m) setCurrent((c) => (c?.id === id ? m : c));
  }, []);
  // The playing song follows edits made in `meta` (range, title ...) without reloading its audio.
  useEffect(() => {
    setCurrent((c) => {
      const m = c && tracks.find((t) => t.id === c.id);
      // Same values: keep the object so effects that depend on it do not re-run.
      return m && !sameMeta(m, c) ? m : c;
    });
  }, [tracks]);
  useEffect(() => {
    let alive = true;
    const network = () => setOffline(!navigator.onLine);
    network();
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    (async () => {
      try {
        await Promise.race([
          db.open(),
          new Promise((_, reject) =>
            setTimeout(
              () =>
                reject(
                  new Error(
                    "기기 저장소 연결 시간이 초과되었습니다. 다른 Tunely 탭을 닫고 다시 열어 주세요.",
                  ),
                ),
              10000,
            ),
          ),
        ]);
        await refresh();
        setInitPhase("설정을 불러오고 있어요");
        const s = await setting<Saved>("player", emptySaved);
        // The position lives in its own small key; it only counts for the same song.
        const pos = await setting<{ id?: string; position?: number } | null>(
          "player-pos",
          null,
        );
        if (
          s.id &&
          pos?.id === s.id &&
          typeof pos.position === "number" &&
          pos.position >= 0
        )
          s.position = pos.position;
        savedRef.current = s;
        setShuffle(s.shuffle);
        // Older saves kept no base order: restoreQueue shuffles the saved order as the base.
        const rq = restoreQueue(s);
        applyQueue(rq.queue, rq.base);
        setRepeat(s.repeat);
        setSpeed(s.speed);
        posRef.current = s.position;
        playerRestored.current = true;
        const savedSort = await setting("library-sort", "new");
        if (SORTS.includes(savedSort)) setSortState(savedSort);
        const savedView = await setting("library-view", "list");
        if (savedView === "grid" || savedView === "list")
          setLibraryViewState(savedView);
        setFavorites(await setting<string[]>("favorite-tracks", []));
        setHistory(await setting<string[]>("search-history", []));
        if (s.id) {
          const t = await getMeta(s.id);
          if (t) {
            setCurrent(t);
            seekRef.current = s.position;
          }
        }
        setInitPhase("로그인 상태를 확인하고 있어요");
        const last = await setting("session-expiry", 0);
        try {
          const res = await api("auth/session");
          const data = await res.json();
          setAuth(true);
          lastRefresh.current = Date.now();
          setExpires(data.expires);
          await setSetting("session-expiry", data.expires);
        } catch {
          if (!navigator.onLine && last > Date.now() / 1000) {
            setAuth(true);
            setExpires(last);
          }
        }
        if (navigator.storage?.persisted)
          void navigator.storage
            .persisted()
            .then(setPersistent)
            .catch(() => {});
        setStandalone(
          window.matchMedia?.("(display-mode: standalone)").matches ||
            (navigator as Navigator & { standalone?: boolean }).standalone ===
              true,
        );
        setHintsClosed({
          install: await setting("hint-install-closed", false),
          persist: await setting("hint-persist-closed", false),
        });
        if (
          "serviceWorker" in navigator &&
          process.env.NODE_ENV === "production"
        )
          void navigator.serviceWorker
            .register("/sw.js")
            .catch(() =>
              setNotice(
                "오프라인 화면 준비에 실패했습니다. 연결 상태를 확인하고 다시 열어 주세요.",
              ),
            );
      } catch (e) {
        setNotice("저장소를 열지 못했습니다. " + errorText(e));
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
    };
  }, [refresh, applyQueue, setShuffle, setNotice]);
  // New app version (service worker): checked whenever the app becomes visible. A waiting
  // worker is applied only on tap, so it never interrupts a song.
  const swReg = useRef<ServiceWorkerRegistration | undefined>(undefined);
  useEffect(() => {
    if (
      !ready ||
      !("serviceWorker" in navigator) ||
      process.env.NODE_ENV !== "production"
    )
      return;
    let alive = true;
    const sw = navigator.serviceWorker;
    const offer = (reg: ServiceWorkerRegistration) => {
      // No controller yet = first install, not an update.
      if (alive && reg.waiting && sw.controller) setUpdateReady(true);
    };
    const watch = (reg: ServiceWorkerRegistration) => {
      swReg.current = reg;
      offer(reg);
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed") offer(reg);
        });
      });
    };
    const check = () => {
      if (document.visibilityState === "visible")
        void swReg.current?.update().catch(() => {});
    };
    void sw.ready.then((reg) => {
      if (alive) {
        watch(reg);
        check();
      }
    });
    document.addEventListener("visibilitychange", check);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", check);
    };
  }, [ready]);
  const updateShown = useRef(false);
  const applyUpdate = useCallback(() => {
    const waiting = swReg.current?.waiting;
    if (!waiting) return;
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
    waiting.postMessage({ type: "SKIP_WAITING" });
  }, []);
  useEffect(() => {
    if (!updateReady || playing || updateShown.current) return;
    updateShown.current = true;
    setNotice({
      text: "새 버전이 있어요",
      action: { label: "다시 열기", run: applyUpdate },
    });
  }, [updateReady, playing, setNotice, applyUpdate]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), notice.action ? 8000 : 6000);
    return () => clearTimeout(t);
  }, [notice, setNotice]);
  // Aborts job polling / receive confirmations, so a late response cannot set a renewed session cookie.
  const jobsAbort = useRef<AbortController | undefined>(undefined);
  const receiveAbort = useRef<AbortController | undefined>(undefined);
  const miscAbort = useRef<AbortController | undefined>(undefined);
  // While the logout request is in flight, new background requests start already aborted.
  const loggingOut = useRef(false);
  const [loggingOutUi, setLoggingOutUi] = useState(false);
  const jobSignal = useCallback(
    (which: "poll" | "receive" | "misc" = "poll") => {
      const ref =
        which === "poll"
          ? jobsAbort
          : which === "receive"
            ? receiveAbort
            : miscAbort;
      if (!ref.current || ref.current.signal.aborted)
        ref.current = new AbortController();
      const outer = ref.current.signal;
      const c = new AbortController();
      const stop = () => c.abort(new DOMException("aborted", "AbortError"));
      const t = setTimeout(
        () => c.abort(new DOMException("timeout", "TimeoutError")),
        12000,
      );
      if (loggingOut.current) {
        clearTimeout(t);
        const a = new AbortController();
        a.abort(new DOMException("aborted", "AbortError"));
        return { signal: a.signal, done: () => {}, cancelled: () => true };
      }
      outer.addEventListener("abort", stop, { once: true });
      return {
        signal: c.signal,
        done: () => {
          clearTimeout(t);
          outer.removeEventListener("abort", stop);
        },
        // Cancelled by logout / effect cleanup (not by the 12 s timeout).
        cancelled: () => outer.aborted,
      };
    },
    [],
  );
  const logoutLocal = useCallback(() => {
    setAuth(false);
    audio.current?.pause();
    abort.current?.abort();
    searchAbort.current?.abort();
    jobsAbort.current?.abort();
    receiveAbort.current?.abort();
    miscAbort.current?.abort();
    void setSetting("session-expiry", 0);
    setNotice("다시 로그인이 필요합니다.");
  }, [setNotice]);
  const renewing = useRef(false);
  const lastRefresh = useRef(0);
  const nextTry = useRef(0);
  const failures = useRef(0);
  const stuck = useRef(0);
  // The server slides the cookie; mirror its new expiry. Resolves "401" only when the session is really gone.
  const refreshSession = useCallback(async (): Promise<
    "ok" | "401" | "fail"
  > => {
    if (renewing.current || loggingOut.current) return "fail";
    renewing.current = true;
    try {
      const res = await api("auth/session");
      const data = await res.json();
      lastRefresh.current = Date.now();
      failures.current = 0;
      // A clock far ahead leaves the new expiry still within a minute of "now": back off
      // 5 min, then 30 min, instead of asking every minute; a healthy expiry resets it.
      if (data.expires <= Date.now() / 1000 + 60) {
        stuck.current += 1;
        nextTry.current =
          Date.now() + (stuck.current === 1 ? 300_000 : 1_800_000);
      } else {
        stuck.current = 0;
        nextTry.current = Date.now() + 60_000;
      }
      setExpires(data.expires);
      await setSetting("session-expiry", data.expires);
      return "ok";
    } catch (e) {
      if ((e as { status?: number }).status === 401) return "401";
      failures.current += 1;
      nextTry.current =
        Date.now() + (failures.current === 1 ? 60_000 : 300_000);
      return "fail";
    } finally {
      renewing.current = false;
    }
  }, []);
  useEffect(() => {
    if (!auth || !expires) return;
    const check = async () => {
      const now = Date.now() / 1000;
      if (now < expires - 60) return;
      if (navigator.onLine) {
        if (Date.now() < nextTry.current) return;
        const r = await refreshSession();
        // Only a real 401 logs out; other failures retry on the next tick.
        if (r === "401") logoutLocal();
        return;
      }
      if (now >= expires) logoutLocal();
    };
    void check();
    const t = setInterval(() => void check(), 15000);
    return () => clearInterval(t);
  }, [auth, expires, refreshSession, logoutLocal]);
  useEffect(() => {
    if (!auth) return;
    const onVisible = () => {
      if (
        document.visibilityState !== "visible" ||
        !navigator.onLine ||
        Date.now() - lastRefresh.current < 3600_000 ||
        Date.now() < nextTry.current
      )
        return;
      void refreshSession().then((r) => {
        if (r === "401") logoutLocal();
      });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [auth, refreshSession, logoutLocal]);
  useEffect(() => {
    savedRef.current = {
      id: current?.id,
      position: posRef.current,
      queue,
      base: baseQueue,
      shuffle,
      repeat,
      speed,
    };
  }, [current, queue, baseQueue, shuffle, repeat, speed]);
  // "player" (queue, order, shuffle, repeat, speed) is written only when one of them changes;
  // the position goes to the small "player-pos" key (15 s, pause, leaving the app).
  useEffect(() => {
    if (!ready || !playerRestored.current) return;
    persistPlayer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, current?.id, queue, baseQueue, shuffle, repeat, speed]);
  useEffect(() => {
    const save = () => persistPos();
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", save);
    return () => {
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", save);
    };
  }, []);
  useEffect(() => {
    if (!current || !audio.current) return;
    const a = audio.current;
    const ho = handoff.current;
    handoff.current = undefined;
    if (ho && ho.id === current.id && srcFor.current === current.id) {
      // next() already put this song on the element and started it (see handOff).
      loadFailed.current = undefined;
      pfEpoch.current++;
      clearTimeout(pfTimer.current);
      curMem.current = { id: current.id, blob: ho.blob };
      pfArmed.current = !a.paused;
      if (pfArmed.current) armPrefetch();
      plog("load-start", { id: current.id, handoff: 1 });
      return () => {
        if (!handoff.current) a.pause();
      };
    }
    let alive = true;
    const loadStarted = Date.now();
    loadFailed.current = undefined;
    // New load: forget the watchdog and the old prefetch plan; take a matching prefetched copy.
    pfEpoch.current++;
    clearTimeout(pfTimer.current);
    stopStall();
    stallRetries.current = 0;
    const pf = prefetched.current;
    prefetched.current = undefined;
    const hit = pf && pf.id === current.id ? pf.blob : undefined;
    dropSpare();
    curMem.current = undefined;
    pfArmed.current = false;
    plog("load-start", { id: current.id, parts: current.parts || 0 });
    if (hit) plog("prefetch-hit", { id: current.id });
    void (
      hit
        ? Promise.resolve({ blob: hit, mem: true })
        : trackAudio(current.id).then((blob) => ({ blob, mem: false }))
    )
      .then(({ blob, mem }) => {
        plog("src-set", {
          id: current.id,
          ms: Date.now() - loadStarted,
          alive,
        });
        if (!alive) return;
        if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
        blobUrl.current = URL.createObjectURL(blob);
        curMem.current = mem ? { id: current.id, blob } : undefined;
        a.muted = false;
        a.src = blobUrl.current;
        srcFor.current = current.id;
        a.playbackRate = savedRef.current.speed;
      })
      .catch((e) => {
        plog("load-failed", { id: current.id, msg: errorText(e) });
        if (alive) loadFailed.current = current.id;
        setNotice(errorText(e));
      });
    return () => {
      alive = false;
      // A handoff has already started the next song on this element: do not pause it.
      if (!handoff.current) a.pause();
    };
  }, [current?.id, auth, ready]);
  // --- Prefetch: keep the next song in memory (one entry) while the current one plays. ---
  const prefetched = useRef<{ id: string; blob: Blob } | undefined>(undefined);
  const prefetching = useRef<{ epoch: number; id: string } | undefined>(
    undefined,
  );
  const pfTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pfEpoch = useRef(0);
  const pfArmed = useRef(false);
  // The current song's in-memory copy (if it was small enough); reused by the stall watchdog.
  const curMem = useRef<{ id: string; blob: Blob } | undefined>(undefined);
  const nextIdRef = useRef<() => string | undefined>(() => undefined);
  nextIdRef.current = () => {
    const ids = queueRef.current.filter((id) =>
      tracks.some((t) => t.id === id),
    );
    return prefetchNextId(ids, current?.id, repeat);
  };
  const runPrefetch = async () => {
    if (loggingOut.current) return;
    const id = nextIdRef.current();
    if (!id) return;
    const skip = (why: string) => plog("prefetch-skip", { id, why });
    if (id === current?.id) return skip("current");
    if (prefetched.current?.id === id) return;
    const epoch = pfEpoch.current;
    const busy = prefetching.current;
    if (busy) {
      // One read at a time: an identical one is already running, else try again shortly.
      if (!(busy.epoch === epoch && busy.id === id)) armPrefetch(1000);
      return;
    }
    const m = tracks.find((t) => t.id === id);
    if (!m) return skip("missing");
    if (trackSize(m) > MEM_MAX) return skip("too-big");
    const mine = { epoch, id };
    prefetching.current = mine;
    // A read that never settles must not block later prefetches; its late result is dropped.
    const release = setTimeout(() => {
      if (prefetching.current === mine) prefetching.current = undefined;
    }, 20000);
    const t0 = Date.now();
    try {
      const blob = await trackAudio(id);
      const copy = await toMemory(blob);
      if (!copy) return skip(blob.size > MEM_MAX ? "too-big" : "copy-failed");
      if (prefetching.current !== mine) return skip("timeout");
      if (
        epoch !== pfEpoch.current ||
        loggingOut.current ||
        nextIdRef.current() !== id
      )
        return skip("stale");
      prefetched.current = { id, blob: copy };
      plog("prefetch", { id, ms: Date.now() - t0, bytes: copy.size });
      armSpare(id, copy);
    } catch {
      skip("error");
    } finally {
      clearTimeout(release);
      if (prefetching.current === mine) prefetching.current = undefined;
    }
  };
  const spareEl = () =>
    audio.current === elA.current ? elB.current : elA.current;
  const dropSpare = () => {
    const sp = spareFor.current;
    spareFor.current = undefined;
    const el = spareEl();
    if (el && sp) {
      el.removeAttribute("src");
      el.load();
    }
    if (sp) URL.revokeObjectURL(sp.url);
  };
  // iOS lets an element start without a tap only after it was played from a tap once
  // (handoff at 11:52 was refused with NotAllowedError): start and stop the spare, muted,
  // inside user taps until it has been unlocked.
  const unlocked = useRef(new WeakSet<HTMLAudioElement>());
  const unlockSpare = () => {
    const el = spareEl();
    if (!el || unlocked.current.has(el)) return;
    unlocked.current.add(el);
    el.muted = true; // stays muted while it is the spare (see armSpare)
    const p = el.play();
    el.pause();
    p?.catch(() => {});
  };
  /** Put the prefetched next song on the spare element and let it load (paused). */
  const armSpare = (id: string, blob: Blob) => {
    const el = spareEl();
    if (!el || spareFor.current?.id === id) return;
    dropSpare();
    const url = URL.createObjectURL(blob);
    spareFor.current = { id, url };
    // Muted while it is the spare: iOS shows the play state of an unmuted element that
    // has played (unlockSpare) on the lock screen, i.e. a paused ▶. handOff unmutes it.
    el.muted = true;
    el.preload = "auto";
    el.src = url;
    el.load();
    const t0 = Date.now();
    el.addEventListener(
      "canplaythrough",
      () => {
        if (spareFor.current?.url === url)
          plog("spare-ready", { id, ms: Date.now() - t0 });
      },
      { once: true },
    );
  };
  const runPrefetchRef = useRef(runPrefetch);
  runPrefetchRef.current = runPrefetch;
  const armPrefetch = (delay = 1500) => {
    clearTimeout(pfTimer.current);
    pfTimer.current = setTimeout(() => void runPrefetchRef.current(), delay);
  };
  // One playing instance: iOS can start a second copy of the app while the first keeps
  // playing in the background (two songs at once, a lock screen that shows the other copy's
  // state). A newly started copy says hello; any older copy stops its audio.
  useEffect(() => {
    if (!("BroadcastChannel" in window)) return;
    const ch = new BroadcastChannel("tunely-instance");
    ch.onmessage = (m: MessageEvent) => {
      const d = m.data as { t?: string; id?: string };
      if (d?.t !== "hello" || d.id === INSTANCE) return;
      const wasPlaying = [elA.current, elB.current].some((el) => el && !el.paused);
      plog("instance-yield", { to: d.id, playing: wasPlaying ? 1 : 0 });
      playOnLoad.current = false;
      stopStall();
      for (const el of [elA.current, elB.current]) el?.pause();
    };
    plog("instance-start", {});
    ch.postMessage({ t: "hello", id: INSTANCE });
    return () => ch.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Queue / repeat / song changed: drop a prefetched copy that is no longer the next song.
  const nextPlanId = (() => {
    const ids = queue.filter((id) => tracks.some((t) => t.id === id));
    return prefetchNextId(ids, current?.id, repeat);
  })();
  useEffect(() => {
    if (prefetched.current && prefetched.current.id !== nextPlanId)
      prefetched.current = undefined;
    // Already playing this song: look for the new next song soon.
    if (nextPlanId && loadedId.current === current?.id && playing)
      armPrefetch(2000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextPlanId, current?.id]);
  useEffect(
    () => () => {
      clearTimeout(pfTimer.current);
      prefetched.current = undefined;
    },
    [],
  );
  // --- Stall watchdog: autoplay after a track switch that never reaches `playing`. ---
  const stallTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const stallWatch = useRef(false);
  const stallRetries = useRef(0);
  const stopStall = () => {
    stallWatch.current = false;
    clearTimeout(stallTimer.current);
  };
  const stallRetryRef = useRef<() => void>(() => {});
  stallRetryRef.current = () => {
    const a = audio.current;
    const id = current?.id;
    if (!a || !id || !stallWatch.current || srcFor.current !== id) return;
    if (a.paused && !playOnLoad.current) return stopStall();
    if (stallRetries.current >= 2) {
      plog("stall-giveup", { id });
      stopStall();
      return;
    }
    const n = ++stallRetries.current;
    plog("stall-retry", {
      id,
      n,
      at: Math.round(a.currentTime * 10) / 10,
      hidden: document.hidden,
    });
    const epoch = pfEpoch.current;
    const mem = curMem.current;
    armStall(); // re-arm now, so a hanging read still gets another retry/give-up
    // Retry 1: the stored Blob as is. Retry 2: an in-memory copy, if it is made within 3 s.
    const source = async () => {
      if (mem && mem.id === id) return { blob: mem.blob, mem: true };
      const blob = await trackAudio(id);
      if (n < 2) return { blob, mem: false };
      const copy = await Promise.race([
        toMemory(blob),
        new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000)),
      ]);
      return { blob: copy ?? blob, mem: !!copy };
    };
    void source()
      .then(({ blob, mem: isMem }) => {
        // Song changed, user paused or it started meanwhile: leave it alone.
        if (epoch !== pfEpoch.current || !stallWatch.current) return;
        plog("stall-swap", { id, n, mem: isMem });
        const old = blobUrl.current;
        blobUrl.current = URL.createObjectURL(blob);
        curMem.current = isMem ? { id, blob } : undefined;
        seekRef.current = Number.isFinite(a.currentTime) ? a.currentTime : 0;
        playOnLoad.current = true;
        a.src = blobUrl.current;
        srcFor.current = id;
        a.playbackRate = savedRef.current.speed;
        if (old) URL.revokeObjectURL(old);
      })
      .catch(() => {}); // the watchdog was re-armed above
  };
  const armStall = () => {
    if (!stallWatch.current) return;
    if (audio.current?.paused && !playOnLoad.current) return stopStall();
    clearTimeout(stallTimer.current);
    stallTimer.current = setTimeout(() => stallRetryRef.current(), 4000);
  };
  useEffect(() => () => clearTimeout(stallTimer.current), []);
  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);
  // iOS Safari rewrites a record's audio Blob whenever any field of the record is updated, so
  // editable fields live in `meta` and `tracks` is never updated. A Blob URL that still goes
  // stale (looks like a format error) is retried once from the DB, continuing at the same spot.
  const audioRetried = useRef(false);
  // Song whose source could not be loaded; tapping it again reloads it from the DB.
  const loadFailed = useRef<string | undefined>(undefined);
  // Last position while the element was actually loaded (an error resets it to 0 first).
  const lastGood = useRef(0);
  const reloadAudio = useCallback(
    async (id: string, resume?: { at: number; play: boolean }) => {
      const a = audio.current;
      if (!a || current?.id !== id) return;
      const at = resume ? resume.at : a.currentTime;
      const wasPlaying = resume ? resume.play : !a.paused;
      const blob = await trackAudio(id);
      const old = blobUrl.current;
      blobUrl.current = URL.createObjectURL(blob);
      seekRef.current = at;
      playOnLoad.current = wasPlaying;
      a.src = blobUrl.current;
      srcFor.current = id;
      a.playbackRate = savedRef.current.speed;
      if (old) URL.revokeObjectURL(old);
    },
    [current?.id],
  );
  const persistPlayer = () => {
    if (!playerRestored.current) return;
    void setSetting("player", savedRef.current);
    persistPos();
  };
  const persistPos = () => {
    if (!playerRestored.current) return;
    const { id, position } = savedRef.current;
    lastSave.current = Date.now();
    void setSetting("player-pos", { id, position });
  };
  // srcFor: song whose source was last put on the element; loadedId: song whose metadata loaded.
  const srcFor = useRef<string>(undefined);
  // Song next() switched to directly (handOff); the load effect then leaves the element alone.
  const handoff = useRef<{ id: string; blob: Blob } | undefined>(undefined);
  const loadedId = useRef<string>(undefined);
  /** Load the current song again from the DB and play it from the start (after a failed load). */
  const retryLoad = (id: string) => {
    plog("retry-load", { id, error: audio.current?.error?.code });
    audioRetried.current = false;
    reloadAudio(id, { at: 0, play: true }).catch((e) =>
      setNotice(errorText(e)),
    );
  };
  const playTrack = useCallback(
    async (t: Meta) => {
      if (current?.id === t.id) {
        if (loadFailed.current === t.id || audio.current?.error) {
          retryLoad(t.id);
          return;
        }
        // Still loading (or swapping): let the pending load start it, do not touch the element.
        if (srcFor.current !== t.id || loadedId.current !== t.id) return;
        playOnLoad.current = false; // no loadedmetadata will follow
        try {
          await audio.current?.play();
        } catch {
          setNotice("재생 버튼을 다시 눌러 주세요.");
        }
        return;
      }
      seekRef.current = 0;
      posRef.current = 0;
      setCurrent(t);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current?.id, auth, ready, setNotice, reloadAudio],
  );
  const playOnLoad = useRef(false);
  /** Play `t` now. With `ids` the list becomes the queue (shuffled after `t` when shuffle is on). */
  const startTrack = (t: Meta, ids?: string[]) => {
    unlockSpare();
    if (audio.current) unlocked.current.add(audio.current);
    playOnLoad.current = true;
    if (ids) {
      const { queue: q, base } = startQueue(ids, t.id, shuffleRef.current);
      applyQueue(q, base);
      plog("queue-start", {
        id: t.id,
        q: base.length,
        shuffle: shuffleRef.current,
      });
    }
    void playTrack(t);
  };
  /** 셔플 재생: turn shuffle on and start from a random song of `ids`. */
  const startShuffled = (ids: string[]) => {
    const list = ids.filter((id) => tracks.some((t) => t.id === id));
    if (!list.length) return;
    setShuffle(true);
    const t = tracks.find(
      (x) => x.id === list[Math.floor(Math.random() * list.length)],
    );
    if (t) startTrack(t, list);
  };
  const toggleShuffle = () => {
    const q = queueRef.current;
    const cur = current?.id;
    if (!shuffleRef.current) {
      shuffleRef.current = true;
      const r = shuffleOn(q, cur);
      applyQueue(r.queue, r.base);
    } else {
      const restored = shuffleOff(q, baseRef.current);
      shuffleRef.current = false;
      applyQueue(restored);
    }
    setShuffleState(shuffleRef.current);
    plog("shuffle", { on: shuffleRef.current, q: queueRef.current.length });
  };
  /** Queue edits. Shuffle keeps `base` in step so turning it off restores a sensible order. */
  const queueInsert = (ids: string[], where: "next" | "end") => {
    const cur = current?.id;
    const uniq = [...new Set(ids)].filter((id) => id !== cur);
    if (!uniq.length) {
      setNotice(cur && ids.includes(cur) ? "지금 재생 중인 곡이에요." : "");
      return;
    }
    if (!cur && where === "next") {
      const first = tracks.find((t) => t.id === uniq[0]);
      if (first) startTrack(first, uniq);
    } else {
      const place = (arr: string[]) => insertIds(arr, uniq, where, cur);
      applyQueue(place(queueRef.current), place(baseRef.current));
    }
    plog("queue-add", { where, n: uniq.length });
    setNotice(
      where === "next"
        ? `${uniq.length}곡을 다음에 재생해요`
        : `${uniq.length}곡을 대기열에 추가했어요`,
    );
  };
  const queueRemove = (ids: string[]) => {
    const before = queueRef.current;
    const base = baseRef.current;
    const keep = (id: string) => !ids.includes(id);
    applyQueue(before.filter(keep), base.filter(keep));
    setQueueSelection(null);
    plog("queue-remove", { n: ids.length });
    setNotice({
      text: ids.length + "곡을 대기열에서 뺐어요",
      action: {
        label: "되돌리기",
        run: () => applyQueue(
          restoreRemoved(queueRef.current, before, ids),
          restoreRemoved(baseRef.current, base, ids),
        ),
      },
    });
  };
  const queueReorder = (ids: string[]) => {
    // `ids` is the visible (existing) queue; keep it as the new play order.
    applyQueue(ids);
    plog("queue-reorder", { q: ids.length });
  };
  /** New round after the queue end: reshuffle (shuffle on), never starting with the song that just played. */
  const reshuffleRound = (ids: string[], cur?: string) => {
    if (!shuffleRef.current || ids.length < 2) return ids;
    const order = reshuffleOrder(ids, cur);
    applyQueue(order);
    return order;
  };
  /** Stop for the sleep timer. `loadNext` also loads the following song (paused) after "이 곡 끝나면". */
  const stopForSleep = (loadNext = false) => {
    if (!sleepRef.current) return;
    const wasTrack = sleepRef.current.mode === "track";
    setSleep(null);
    const a = audio.current;
    stopStall();
    const loadPending = playOnLoad.current;
    // A song that is still loading must not start by itself after the timer fired.
    playOnLoad.current = false;
    const wasPlaying = !!a && !a.paused;
    plog("sleep-stop", { mode: wasTrack ? "track" : "time", id: current?.id });
    if (a) {
      a.pause();
      a.volume = 1;
    }
    const rangeStart = enforceRef.current.enforce
      ? enforceRef.current.start
      : 0;
    if (loadNext && repeat === "one") {
      // Repeat-one: stay on this song, back at its start, paused.
      if (a) a.currentTime = rangeStart;
    } else if (loadNext) {
      const ids = queueRef.current.filter((id) =>
        tracks.some((t) => t.id === id),
      );
      const nid = sleepNext(ids, current?.id, repeat, (x) =>
        reshuffleRound(x, current?.id),
      );
      const t = tracks.find((x) => x.id === nid);
      if (t && t.id !== current?.id) {
        playOnLoad.current = false;
        void playTrack(t);
      } else if (a) a.currentTime = rangeStart;
    }
    if (wasPlaying || loadNext || loadPending)
      setNotice("수면 타이머로 멈췄어요");
  };
  /**
   * End of a song with the next one already in memory: switch the source and call play() right
   * here, in the same task. iOS keeps a page in the background (another app open, screen locked)
   * alive only while its audio plays; the normal path (state -> effect -> load -> play) leaves a
   * gap in which the page can be suspended, so the next song never starts.
   */
  /**
   * Diagnostics only (no retry: the #48 pause/play retry never helped and its pause
   * turned the lock screen to paused). Log whether time moved 2 s after a handoff.
   */
  const checkHandoff = (el: HTMLAudioElement, url: string, id: string, t0: number) => {
    const start = el.currentTime;
    setTimeout(() => {
      if (audio.current !== el || blobUrl.current !== url || el.paused) return;
      if (el.currentTime - start > 0.3) return;
      plog("handoff-stuck", {
        id,
        at: Math.round(el.currentTime * 10) / 10,
        rs: el.readyState,
        muted: el.muted ? 1 : 0,
        ms: Date.now() - t0,
      });
    }, 2000);
  };
  const handOff = (a: HTMLAudioElement, t: Meta, blob: Blob) => {
    prefetched.current = undefined;
    const sp = spareEl();
    if (sp && spareFor.current?.id === t.id && sp.error) {
      plog("spare-failed", { id: t.id, code: sp.error.code });
      dropSpare();
      // A fresh source can stall while iOS is locked.
      if (document.hidden) {
        if (!a.paused) a.pause();
        setNotice("다음 곡을 준비하지 못했습니다. 다음 곡 버튼을 눌러 주세요.");
        return;
      }
    }
    if (sp && spareFor.current?.id === t.id) {
      // Already loaded on the spare element: switch elements and only call play().
      const url = spareFor.current.url;
      spareFor.current = undefined;
      plog("handoff", {
        from: current?.id,
        to: t.id,
        spare: 1,
        rs: sp.readyState,
        early: a.ended ? 0 : 1,
      });
      // The old element keeps playing until the spare does: with no element playing,
      // a hidden page loses its audio session and the new one plays silently.
      const old = blobUrl.current;
      blobUrl.current = url;
      audio.current = sp;
      setPositionAudio(sp === elA.current ? elA : elB);
      handoff.current = { id: t.id, blob };
      playOnLoad.current = false;
      seekRef.current = null;
      srcFor.current = t.id;
      lastGood.current = 0;
      advanced.current = false;
      sp.muted = false;
      sp.volume = 1;
      sp.playbackRate = savedRef.current.speed;
      const r = trackRange(t);
      const applyMeta = () => {
        if (audio.current !== sp || blobUrl.current !== url) return;
        loadedId.current = t.id;
        setDuration(Number.isFinite(sp.duration) ? sp.duration : 0);
        if (r.trimmed && sp.currentTime < r.start - 0.05)
          sp.currentTime = r.start;
      };
      if (sp.readyState >= 1) {
        if (sp.currentTime > 0 && !r.trimmed) sp.currentTime = 0;
        applyMeta();
      } else sp.addEventListener("loadedmetadata", applyMeta, { once: true });
      const t0 = Date.now();
      void sp.play().catch((e: unknown) => {
        const err = e as { name?: string; message?: string };
        if (err?.name === "AbortError") return;
        if (audio.current !== sp || blobUrl.current !== url) return;
        stopStall();
        plog("play-rejected", {
          id: t.id,
          name: err?.name,
          msg: String(err?.message || "").slice(0, 120),
        });
        setNotice("재생 버튼을 눌러 주세요.");
      });
      // Free the old element once the new one plays (its events are ignored now that it
      // is not `audio`). Skip if it was re-armed as the spare in the meantime.
      let freed = false;
      const freeOld = () => {
        if (freed) return;
        freed = true;
        clearTimeout(freeTimer);
        sp.removeEventListener("playing", freeOld);
        if (audio.current === a) return;
        if (!old || a.src === old) {
          if (!a.paused) a.pause();
          a.removeAttribute("src");
          a.load();
        }
        if (old) URL.revokeObjectURL(old);
      };
      const freeTimer = setTimeout(freeOld, 2000);
      sp.addEventListener("playing", freeOld, { once: true });
      stallRetries.current = 0;
      stallWatch.current = true;
      armStall();
      checkHandoff(sp, url, t.id, t0);
      posRef.current = 0;
      setCurrent(t);
      return;
    }
    const old = blobUrl.current;
    const url = URL.createObjectURL(blob);
    blobUrl.current = url;
    handoff.current = { id: t.id, blob };
    playOnLoad.current = false;
    seekRef.current = null;
    a.src = blobUrl.current;
    srcFor.current = t.id;
    a.playbackRate = savedRef.current.speed;
    if (old) URL.revokeObjectURL(old);
    const r = trackRange(t);
    if (r.trimmed)
      a.addEventListener(
        "loadedmetadata",
        () => {
          if (
            audio.current === a &&
            blobUrl.current === url &&
            a.currentTime < r.start - 0.05
          )
            a.currentTime = r.start;
        },
        { once: true },
      );
    plog("handoff", { from: current?.id, to: t.id });
    void a.play().catch((e: unknown) => {
      const err = e as { name?: string; message?: string };
      if (err?.name === "AbortError") return;
      if (audio.current !== a || blobUrl.current !== url) return;
      stopStall();
      plog("play-rejected", {
        id: t.id,
        name: err?.name,
        msg: String(err?.message || "").slice(0, 120),
      });
      setNotice("재생 버튼을 눌러 주세요.");
    });
    // Watchdog in case it never reaches `playing` (onPlaying stops it).
    stallRetries.current = 0;
    stallWatch.current = true;
    armStall();
    posRef.current = 0;
    setCurrent(t);
  };
  const next = useCallback(
    (delta = 1, ended = false) => {
      const ids = queueRef.current.filter((id) =>
        tracks.some((t) => t.id === id),
      );
      if (!ids.length) {
        plog("next-skip", { why: "empty-queue", ended });
        return;
      }
      if (ended && sleepRef.current?.mode === "track") {
        stopForSleep(true);
        return;
      }
      if (ended && repeat === "one") {
        if (audio.current) {
          const r = trackRange(current);
          audio.current.currentTime =
            r.trimmed && trimFor?.id !== current?.id && untrimmed !== current?.id ? r.start : 0;
          playAcc.current = {
            id: current?.id || "",
            secs: 0,
            last: audio.current.currentTime,
            counted: false,
          };
          void audio.current
            .play()
            .catch(() => setNotice("재생 버튼을 눌러 주세요."));
        }
        return;
      }
      const a = audio.current;
      const { enforce: on, start } = enforceRef.current;
      const here = ids.indexOf(current?.id || "");
      // 이전: more than 3s in -> back to the start of the song (or of its range) first.
      if (delta < 0 && !ended && a && here >= 0) {
        // Right after a skip the element still holds the old song until metadata loads.
        const heard =
          loadedId.current === current?.id
            ? a.currentTime - (on ? start : 0)
            : 0;
        if (heard > 3) {
          a.currentTime = on ? start : 0;
          notePos(a.currentTime);
          plog("prev-restart", { id: current?.id, heard: Math.round(heard) });
          return;
        }
      }
      const pick = pickNext({
        ids,
        here,
        delta,
        ended,
        repeat,
        reshuffle: (x) => reshuffleRound(x, current?.id),
      });
      if (pick.type === "queue-end") {
        plog("next-skip", {
          why: "queue-end",
          ended,
          from: current?.id,
          q: ids.length,
        });
        return;
      }
      if (pick.type === "restart") {
        if (a) a.currentTime = on ? start : 0;
        return;
      }
      const t = tracks.find((t) => t.id === pick.id);
      plog("next", {
        delta,
        ended,
        from: current?.id,
        to: t?.id,
        q: ids.length,
      });
      if (!t) return;
      const pf = prefetched.current;
      // Also for a skip (e.g. the lock screen's next button) when the spare holds that
      // song: a new source on the playing element waits until the screen is on (14:07, 14:10).
      const spareReady = delta === 1 && spareFor.current?.id === t.id;
      if (
        (ended || spareReady) &&
        a &&
        pf &&
        pf.id === t.id &&
        t.id !== current?.id
      ) {
        handOff(a, t, pf.blob);
        return;
      }
      playOnLoad.current = true;
      void playTrack(t);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tracks, current, repeat, playTrack, trimFor, untrimmed, applyQueue],
  );
  useEffect(() => {
    if (!("mediaSession" in navigator) || !current) return;
    const ms = navigator.mediaSession;
    let artworkURL: string | undefined;
    if (current.art) artworkURL = URL.createObjectURL(current.art);
    ms.metadata = new MediaMetadata({
      title: current.title,
      artist: current.artist,
      album: "Tunely",
      artwork: artworkURL ? [{ src: artworkURL }] : [],
    });
    const handlers: Record<string, MediaSessionActionHandler | null> = {
      play: () => {
        void audio.current?.play().catch(() => {});
      },
      pause: () => {
        playOnLoad.current = false;
        stopStall();
        audio.current?.pause();
      },
      previoustrack: () => next(-1),
      nexttrack: () => next(),
      seekto: (d) => {
        if (audio.current && d.seekTime !== undefined) {
          const { enforce: on, start } = enforceRef.current;
          audio.current.currentTime = (on ? start : 0) + d.seekTime;
        }
      },
      // iOS shows either ±10s or previous/next on the lock screen, never both.
      // Clearing the seek actions makes it show previous/next track buttons.
      seekbackward: null,
      seekforward: null,
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        ms.setActionHandler(action as MediaSessionAction, handler);
      } catch {}
    }
    return () => {
      if (artworkURL) URL.revokeObjectURL(artworkURL);
      for (const action of Object.keys(handlers)) {
        try {
          ms.setActionHandler(action as MediaSessionAction, null);
        } catch {}
      }
    };
  }, [current, next]);
  useEffect(() => {
    setNowPlaying(playing ? "playing" : "paused");
  }, [playing]);
  async function login(e: React.FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    try {
      const r = await api("auth/login", { password });
      const d = await r.json();
      await setSetting("session-expiry", d.expires);
      setExpires(d.expires);
      setAuth(true);
      setPassword("");
      if (navigator.storage?.persist)
        void navigator.storage
          .persist()
          .then(setPersistent)
          .catch(() => {});
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setLoginBusy(false);
    }
  }
  const rememberSearch = (text: string) => {
    const list = [text, ...history.filter((h) => h !== text)].slice(
      0,
      SEARCH_HISTORY_MAX,
    );
    setHistory(list);
    void setSetting("search-history", list);
  };
  const saveHistory = (list: string[]) => {
    setHistory(list);
    void setSetting("search-history", list);
  };
  async function search(
    e?: React.FormEvent,
    sortBy = searchSort,
    limit = 20,
    text = query.trim(),
  ) {
    e?.preventDefault();
    text = text.replace(/\s+/g, " ").trim();
    if (!text) return;
    const more = limit > 20;
    if (!more) rememberSearch(text);
    searchAbort.current?.abort();
    const c = new AbortController();
    searchAbort.current = c;
    if (more) setLoadingMore(true);
    else {
      setSearching(true);
      setSearched(true);
      setPicked([]);
      setSearchLimit(20);
    }
    try {
      if (/^https?:/.test(text)) {
        const v = canonicalClient(text);
        setLastQuery("");
        setResults([
          {
            ...v,
            title: "URL에서 가져오기",
            artist: "다운로드 시 영상 정보 확인",
            duration: 0,
          },
        ]);
        return;
      }
      // yt-dlp can't continue a search, so "more" asks again for 40 or 60 results.
      const r = await api(
        "search",
        { query: text, sort: sortBy, limit },
        c.signal,
      );
      const items: Result[] = await r.json();
      setResults(items);
      setSearchLimit(limit);
      setLastQuery(text);
    } catch (e) {
      if (!c.signal.aborted) {
        if (!more) setResults([]);
        // The search server (yt-dlp) is down or busy; pasting a video URL still works.
        const st = (e as { status?: number }).status;
        setNotice(
          errorText(e) +
            (st === 502 || st === 503 || st === 504
              ? " 영상 URL을 붙여 넣어도 저장할 수 있어요."
              : ""),
        );
      }
    } finally {
      if (!c.signal.aborted) {
        setSearching(false);
        setLoadingMore(false);
      }
    }
  }
  const libraryLoaded = useRef(false);
  /** Backup title/artist/range of a song: memory, then the saved restore-meta, then one /api/library lookup. */
  const metaFor = useCallback(async (videoId: string) => {
    const mem = serverMeta.current.get(videoId);
    if (mem) return mem;
    try {
      const saved = (await setting<RestoreMeta>("restore-meta", {}))[videoId];
      if (saved) {
        const m: LibTrack = {
          video_id: videoId,
          title: saved.title,
          artist: saved.artist,
          duration: 0,
          trim_start: saved.trim_start,
          trim_end: saved.trim_end,
        };
        serverMeta.current.set(videoId, m);
        return m;
      }
    } catch {}
    if (!libraryLoaded.current && !loggingOut.current) {
      try {
        const d: { tracks: LibTrack[] } = await (await api("library")).json();
        libraryLoaded.current = true;
        d.tracks.forEach((t) => serverMeta.current.set(t.video_id, t));
      } catch {}
    }
    return serverMeta.current.get(videoId);
  }, []);
  // Per job: how often receiving failed, when to try again, and whether only a tap may retry.
  const receiveRetry = useRef(
    new Map<string, { n: number; at: number; manual: boolean }>(),
  );
  // Jobs this device received or cancelled itself (so their disappearance is not "cleaned up").
  const handledJobs = useRef(new Set<string>());
  const receive = useCallback(
    async (job: Job, manual = false) => {
      if (
        !job.audio_urls?.length ||
        job.transfer_error ||
        receivingRef.current.has(job.id)
      )
        return;
      if (manual) receiveRetry.current.delete(job.id);
      receivingRef.current.add(job.id);
      const mark = (patch: Partial<Job>) =>
        setJobs((old) =>
          old.map((j) => (j.id === job.id ? { ...j, ...patch } : j)),
        );
      mark({ receiving: true, receiveError: undefined });
      try {
        if (!(await db.tracks.get(job.video_id))) {
          const urls = job.audio_urls || [];
          if (!urls.length) throw new Error("받을 음원이 없습니다.");
          const total = job.size || 0;
          if (total && navigator.storage?.estimate) {
            const e = await navigator.storage.estimate();
            // Chunks of this job already stored do not need space again.
            const have = (
              await db.parts.where("track").equals(job.video_id).toArray()
            )
              .filter((p) => p.job === job.id)
              .reduce((n, p) => n + p.blob.size, 0);
            if (e.quota && total - have > e.quota - (e.usage || 0))
              throw new Error(QUOTA_TEXT);
          }
          // Each chunk (≤40MB) goes straight to IndexedDB, so a 10-hour file
          // never has to sit in memory at once. Saved chunks survive a retry.
          const fetchPart = async (url: string) => {
            const r = await fetch(url, { signal: AbortSignal.timeout(300000) });
            if (!r.ok) throw new Error(`음원을 받지 못했습니다. (${r.status})`);
            const blob = await r.blob();
            if (!blob.size) throw new Error("빈 오디오 파일입니다.");
            return blob;
          };
          let single: Blob | undefined;
          if (urls.length === 1) single = await fetchPart(urls[0]);
          else {
            // Chunks of another upload (or from an older app version) must not be mixed in.
            await resetStaleParts(job.video_id, job.id);
            for (let i = 0; i < urls.length; i++) {
              mark({ receivePercent: Math.round((i / urls.length) * 100) });
              if (await db.parts.get([job.video_id, i])) continue;
              await db.parts.put({
                track: job.video_id,
                index: i,
                blob: await fetchPart(urls[i]),
                job: job.id,
              });
            }
          }
          let art: Blob | undefined;
          try {
            if (job.cover_url) {
              const c = await fetch(job.cover_url, {
                signal: AbortSignal.timeout(20000),
              });
              if (c.ok) art = await c.blob();
            }
          } catch {}
          if (loggingOut.current)
            throw new DOMException("logging out", "AbortError");
          const meta = await metaFor(job.video_id);
          if (loggingOut.current)
            throw new DOMException("logging out", "AbortError");
          // Check the chunks and add the song in one transaction: a song is only ever
          // saved with a complete set; incomplete chunks are dropped (no song record yet).
          const outcome = await db.transaction(
            "rw",
            db.tracks,
            db.parts,
            db.meta,
            async () => {
              if (await db.tracks.get(job.video_id)) return "exists";
              if (!single) {
                const parts = await db.parts
                  .where("track")
                  .equals(job.video_id)
                  .toArray();
                const sum = parts.reduce((n, p) => n + p.blob.size, 0);
                if (
                  parts.length !== urls.length ||
                  parts.some((p) => p.job !== job.id) ||
                  (total && sum !== total)
                ) {
                  await db.parts.where("track").equals(job.video_id).delete();
                  return "mismatch";
                }
              }
              const added = Date.now();
              const title = meta?.title || job.title;
              const artist = meta?.artist || job.artist;
              const trim = meta?.trim_end
                ? { start: meta.trim_start || 0, end: meta.trim_end }
                : undefined;
              const artBlob = art?.size
                ? new Blob([art], { type: "image/jpeg" })
                : undefined;
              const url = "https://www.youtube.com/watch?v=" + job.video_id;
              const codec = job.source_codec || undefined;
              const peaks = job.peaks || undefined;
              const audioBlob = single
                ? new Blob([single], { type: "audio/mp4" })
                : undefined;
              // The song and its display record are added together (one transaction).
              await db.tracks.add({
                id: job.video_id,
                title,
                artist,
                duration: job.duration,
                url,
                codec,
                peaks,
                trim,
                art: artBlob,
                ...(audioBlob
                  ? { audio: audioBlob }
                  : { parts: urls.length, size: total }),
                added,
              });
              await db.meta.put({
                id: job.video_id,
                title,
                artist,
                duration: job.duration,
                url,
                codec,
                peaks,
                trim,
                art: artBlob,
                parts: audioBlob ? undefined : urls.length,
                size: audioBlob ? audioBlob.size : total,
                added,
              });
              return "added";
            },
          );
          if (outcome === "mismatch")
            throw new Error(
              "받은 음원 조각이 맞지 않아 처음부터 다시 받아요. 잠시 후 다시 시도할게요.",
            );
          // Cover colour for the player (DESIGN.md 3.3). Written to meta only, never tracks.
          if (outcome === "added" && art?.size) {
            const id = job.video_id;
            void sampleTint(new Blob([art], { type: "image/jpeg" }))
              .then((tint) =>
                tint === undefined ? undefined : db.meta.update(id, { tint }),
              )
              .catch(() => {});
          }
          await refresh();
          // iOS may grant persistent storage once there is something worth keeping.
          if (outcome === "added" && navigator.storage?.persist)
            void navigator.storage
              .persisted()
              .then((p) => (p ? true : navigator.storage.persist()))
              .then((ok) => {
                setPersistent(ok);
                // Asked again after the first song and still refused: now worth telling.
                if (!ok) setPersistRefused(true);
              })
              .catch(() => {});
        }
        handledJobs.current.add(job.id);
        void updateRestoreMeta((m) => void delete m[job.video_id]).catch(
          () => {},
        );
        const rs = jobSignal("receive");
        try {
          await api(`jobs/${job.id}/received`, {}, rs.signal);
        } finally {
          rs.done();
        }
        receiveRetry.current.delete(job.id);
        setJobs((old) => old.filter((j) => j.id !== job.id));
        setNotice(`‘${job.title}’을 보관함에 담았어요.`);
      } catch (e) {
        const quota = isQuota(e);
        const prev = receiveRetry.current.get(job.id);
        const n = (prev?.n ?? 0) + 1;
        receiveRetry.current.set(job.id, {
          n,
          at: Date.now() + RETRY_WAIT[Math.min(n - 1, RETRY_WAIT.length - 1)],
          manual: quota,
        });
        mark({
          receiving: false,
          receiveError: quota
            ? QUOTA_TEXT
            : e instanceof DOMException &&
                (e.name === "AbortError" || e.name === "TimeoutError")
              ? CUT_TEXT
              : errorText(e),
        });
      } finally {
        receivingRef.current.delete(job.id);
      }
    },
    [refresh, metaFor, setNotice, jobSignal],
  );
  useEffect(() => {
    if (!auth) return;
    setPlaylogPoster(async (events) => {
      const s = jobSignal("misc");
      try {
        return await api(
          "debug/playback",
          { device: navigator.userAgent.slice(0, 280), events },
          s.signal,
        );
      } finally {
        s.done();
      }
    });
    const vis = () => {
      plog(document.hidden ? "hidden" : "visible", {
        id: audio.current && !audio.current.paused ? "playing" : "paused",
      });
      void flushPlaylog();
    };
    document.addEventListener("visibilitychange", vis);
    const timer = setInterval(() => void flushPlaylog(), 60000);
    void flushPlaylog();
    return () => {
      document.removeEventListener("visibilitychange", vis);
      clearInterval(timer);
    };
  }, [auth, jobSignal]);
  useEffect(() => {
    if (!auth) return;
    setSyncPoster(async (body) => {
      const s = jobSignal("misc");
      try {
        return await api("library/sync", body, s.signal);
      } finally {
        s.done();
      }
    });
    const update = () => setSyncInfo(syncStatus());
    const off = onSyncChange(update);
    update();
    void initialBackup().then(flushLibrary);
    const retry = () => {
      if (document.visibilityState === "visible") void flushLibrary();
    };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      off();
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [auth]);
  // Ask for the device name once; "나중에" is remembered (the name can be changed in settings).
  const nameAsked = useRef(false);
  useEffect(() => {
    if (
      !auth ||
      !ready ||
      nameAsked.current ||
      deviceName() !== null ||
      nameWasAsked()
    )
      return;
    nameAsked.current = true;
    setNameSheet({
      value: defaultDeviceName(navigator.userAgent, navigator.maxTouchPoints),
      first: true,
    });
  }, [auth, ready]);
  useEffect(() => {
    if (!auth || offline || tab !== "settings") return;
    void loadDevices().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth, offline, tab]);
  useEffect(() => {
    if (!auth) return;
    if (!pushSupported()) return setPushState("unsupported");
    if (Notification.permission === "denied") return setPushState("denied");
    (async () => {
      try {
        const sub = await (await swReady()).pushManager.getSubscription();
        if (sub && Notification.permission === "granted") {
          setPushState("on");
          // Re-register so the server still knows this phone after any cleanup.
          await api("push/subscribe", sub.toJSON()).catch(() => {});
        } else setPushState("off");
      } catch {
        setPushState("off");
      }
    })();
  }, [auth]);
  async function enablePush() {
    setPushState("busy");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await swReady();
      const { key } = await (await api("push/key")).json();
      const sub =
        (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: b64ToBytes(key),
        }));
      await api("push/subscribe", sub.toJSON());
      setPushState("on");
      setNotice("알림을 켰어요. PC가 곡을 준비하면 알려 드릴게요.");
    } catch (e) {
      setPushState("off");
      setNotice(errorText(e));
    }
  }
  async function disablePush() {
    setPushState("busy");
    try {
      const sub = await (await swReady()).pushManager.getSubscription();
      if (sub) {
        await api("push/unsubscribe", { endpoint: sub.endpoint }).catch(
          () => {},
        );
        await sub.unsubscribe();
      }
      setPushState("off");
    } catch (e) {
      setPushState("on");
      setNotice(errorText(e));
    }
  }
  async function loadDevices(): Promise<DeviceList> {
    const list: DeviceList = await (await api("devices")).json();
    setDevices(list);
    return list;
  }
  async function saveDeviceName() {
    if (!nameSheet) return;
    const name = nameSheet.value.trim().slice(0, 40);
    if (!name) return;
    setRestoreBusy(true);
    try {
      await api("devices/me", { name }, undefined, "PUT");
      setDeviceName(name);
      setNameSheet(null);
      void loadDevices().catch(() => {});
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setRestoreBusy(false);
    }
  }
  async function openDevicePicker() {
    setRestoreBusy(true);
    try {
      await loadDevices();
      setDevicePicker({ code: "", error: "" });
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setRestoreBusy(false);
    }
  }
  // Choosing a source only reads its backup; adopting its id happens in runRestore.
  async function chooseSource(source: RestoreSource) {
    setDevicePicker(null);
    await openRestore(source);
  }
  async function findByCode() {
    if (!devicePicker) return;
    const code = normalizeCode(devicePicker.code);
    if (!code) {
      setDevicePicker({
        ...devicePicker,
        error:
          "복구 코드는 8자예요. 설정의 '기기'에 적어 둔 코드를 확인해 주세요.",
      });
      return;
    }
    // Your own code is just this device's backup; the server would refuse to adopt it.
    if (devices?.device?.code === code) {
      await chooseSource({
        kind: "self",
        label: devices.device.name || "이 기기",
        last_seen: devices.device.last_seen,
      });
      return;
    }
    setRestoreBusy(true);
    try {
      const r: { name: string; last_seen: string | null } = await (
        await api("devices/lookup", { code })
      ).json();
      setDevicePicker(null);
      await openRestore({
        kind: "code",
        label: r.name || "이름 없는 기기",
        code,
        last_seen: r.last_seen,
      });
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 404 || status === 429)
        setDevicePicker({ ...devicePicker, error: errorText(e) });
      else setNotice(errorText(e));
    } finally {
      setRestoreBusy(false);
    }
  }
  async function deleteLegacy() {
    setRestoreBusy(true);
    try {
      await api("devices/legacy", undefined, undefined, "DELETE");
      setLegacyDelete(false);
      await loadDevices();
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setRestoreBusy(false);
    }
  }
  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(formatCode(code));
      setNotice("복구 코드를 복사했어요.");
    } catch {
      setNotice("복사하지 못했어요. 코드를 직접 적어 두세요.");
    }
  }
  async function openRestore(source: RestoreSource) {
    setRestoreBusy(true);
    try {
      await flushLibrary();
      const d: { tracks: LibTrack[]; playlists: LibPlaylist[] } = await (
        await api(
          source.kind === "legacy"
            ? "library?device=legacy"
            : source.kind === "code"
              ? "library?code=" + encodeURIComponent(source.code ?? "")
              : "library",
        )
      ).json();
      d.tracks.forEach((t) => serverMeta.current.set(t.video_id, t));
      const have = new Set(await db.tracks.toCollection().primaryKeys());
      const lists = new Set(await db.playlists.toCollection().primaryKeys());
      const missing = d.tracks.filter((t) => !have.has(t.video_id));
      setRestore({
        tracks: missing,
        playlists: d.playlists.filter((p) => !lists.has(p.id)),
        total: d.tracks.length,
        source,
      });
      setRestorePicks(missing.map((t) => t.video_id));
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setRestoreBusy(false);
    }
  }
  async function runRestore(warned = false) {
    if (!restore) return;
    setRestoreBusy(true);
    try {
      // Adopt the device found by code only now, and only while this library is empty.
      const src = restore.source;
      const local = (await db.tracks.count()) + (await db.playlists.count());
      if (shouldAdopt(src.kind, local)) {
        if (!warned && recentlyActive(src.last_seen, Date.now())) {
          setDeviceWarn(src);
          return;
        }
        setDeviceWarn(null);
        // No backup batch may start or still be in flight under the old id while it is replaced.
        pauseSync();
        try {
          await whenIdle();
          const r: { id: string; name: string; code: string } = await (
            await api("devices/adopt", { code: src.code })
          ).json();
          setDeviceId(r.id);
          setDeviceName(r.name);
          // The old device row (and its code) is gone: show the adopted one at once, whatever the reload below does.
          setDevices((d) => ({
            legacy: d?.legacy ?? null,
            device: {
              name: r.name,
              code: r.code,
              tracks: 0,
              playlists: 0,
              last_seen: new Date().toISOString(),
            },
          }));
          resetForAdopt();
        } finally {
          resumeSync();
        }
        void loadDevices().catch(() => {});
      }
      // Playlists come back right away; their songs appear as each one is received.
      for (const pl of restore.playlists)
        if (!(await db.playlists.get(pl.id)))
          await db.playlists.add({
            id: pl.id,
            name: pl.name,
            tracks: pl.tracks,
          });
      await refresh();
      const picked = restore.tracks.filter((t) =>
        restorePicks.includes(t.video_id),
      );
      // Keep the backup's titles/ranges until each song is really saved (survives an app restart).
      if (picked.length)
        await updateRestoreMeta((m) => {
          for (const t of picked)
            m[t.video_id] = {
              title: t.title,
              artist: t.artist,
              trim_start: t.trim_start ?? null,
              trim_end: t.trim_end ?? null,
            };
        }).catch(() => {});
      if (picked.length)
        await enqueue(
          picked.map((t) => ({
            id: t.video_id,
            title: t.title,
            artist: t.artist,
            duration: t.duration,
            url: "https://www.youtube.com/watch?v=" + t.video_id,
          })),
        );
      else if (restore.playlists.length)
        setNotice(`재생목록 ${restore.playlists.length}개를 복구했어요.`);
      setRestore(null);
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setRestoreBusy(false);
    }
  }
  // Jobs this device has seen in the server queue; one that vanishes without being received or
  // cancelled here was cleaned up by the server (expired).
  const knownJobs = useRef(new Map<string, string>());
  const jobFails = useRef(0);
  const jobsOk = useRef(0);
  const orphansChecked = useRef(false);
  const syncJobs = useCallback(async () => {
    const js = jobSignal();
    try {
      const r = await api("jobs", undefined, js.signal);
      js.done();
      const d: { jobs: Job[]; agent: { online: boolean } } = await r.json();
      jobFails.current = 0;
      setJobsDown(false);
      jobsOk.current = Date.now();
      setAgentOnline(d.agent.online);
      setJobs((old) => {
        const merged = d.jobs.map((j) => {
          const prev = old.find((o) => o.id === j.id);
          return prev
            ? {
                ...j,
                receiving: prev.receiving,
                receivePercent: prev.receivePercent,
                receiveError: prev.receiveError,
              }
            : j;
        });
        // Same content as before: keep the old array so nothing re-renders.
        return merged.length === old.length &&
          merged.every((j, i) => sameJob(j, old[i]))
          ? old
          : merged;
      });
      // Expired requests (H1): known before, gone now, not saved or cancelled on this device.
      const serverIds = new Set(d.jobs.map((j) => j.id));
      const gone: string[] = [];
      for (const [id, video] of knownJobs.current)
        if (!serverIds.has(id)) {
          knownJobs.current.delete(id);
          // Another job for the same song is still in the list: nothing was lost.
          if (
            !handledJobs.current.has(id) &&
            !d.jobs.some((j) => j.video_id === video)
          )
            gone.push(video);
        }
      for (const j of d.jobs)
        if (["queued", "processing", "ready"].includes(j.status))
          knownJobs.current.set(j.id, j.video_id);
      if (gone.length) {
        const lost: string[] = [];
        for (const v of gone) {
          try {
            if (!(await db.tracks.get(v))) lost.push(v);
          } catch {}
        }
        if (lost.length) {
          setNotice(
            `기한이 지나 정리된 저장 요청 ${lost.length}개가 있어요. 다시 찾아 저장해 주세요.`,
          );
          void dropOrphanParts(lost).catch(() => {});
        }
      }
      // Once per launch: chunks of songs that are neither saved nor still in the server queue.
      if (!orphansChecked.current) {
        orphansChecked.current = true;
        void cleanOrphanParts(new Set(d.jobs.map((j) => j.video_id))).catch(
          () => {},
        );
      }
      for (const j of d.jobs) {
        if (j.status !== "ready" || j.transfer_error) continue;
        const rt = receiveRetry.current.get(j.id);
        if (rt && (rt.manual || Date.now() < rt.at)) continue;
        await receive(j);
      }
    } catch {
      js.done();
      if (js.cancelled()) return;
      if (++jobFails.current >= 2) {
        setJobsOkAt(jobsOk.current);
        setJobsDown(true);
        setAgentOnline(undefined);
      }
    }
  }, [receive, setNotice, jobSignal]);
  const activeJobs = jobs.some((j) =>
    ["queued", "processing", "ready"].includes(j.status),
  );
  // PC off and nothing being processed or waiting to be received: no need to ask every 5 s.
  const fastPoll =
    activeJobs &&
    !(
      agentOnline === false &&
      !jobs.some((j) => j.status === "processing" || j.status === "ready")
    );
  useEffect(() => {
    if (!auth || offline) return;
    const visible = () => document.visibilityState === "visible";
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = setInterval(() => void syncJobs(), fastPoll ? 5000 : 30000);
    };
    const onVis = () => {
      if (visible()) {
        void syncJobs();
        start();
      } else {
        clearInterval(timer);
        timer = undefined;
      }
    };
    if (visible()) {
      void syncJobs();
      start();
    }
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(timer);
      jobsAbort.current?.abort();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [auth, offline, fastPoll, syncJobs]);
  // Pull-to-refresh: everything that normally waits for a timer or a tab visit, now. Never throws.
  const pullRefresh = async () => {
    const online = navigator.onLine && !offline;
    const work: Promise<unknown>[] = [refresh()];
    if (online && auth) {
      work.push(syncJobs(), flushLibrary());
      if (tab === "settings") work.push(loadDevices());
    }
    const bad = (await Promise.allSettled(work)).find(
      (r) => r.status === "rejected",
    );
    if (bad) setNotice(errorText((bad as PromiseRejectedResult).reason));
  };
  const queuedIds = useMemo(() => new Set(jobs.map((j) => j.video_id)), [jobs]);
  const pickedResults = results.filter((t) => picked.includes(t.id) &&
    !tracks.some((x) => x.id === t.id) && !queuedIds.has(t.id));
  const pickedSeconds = pickedResults.every((t) => t.duration > 0)
    ? pickedResults.reduce((sum, t) => sum + t.duration, 0) : 0;
  async function enqueue(items: Result[]) {
    const fresh = items.filter(
      (t) =>
        !tracks.some((x) => x.id === t.id) &&
        !jobs.some((j) => j.video_id === t.id),
    );
    setPicked([]);
    if (!fresh.length) {
      setNotice("이미 보관 중이거나 대기열에 있는 음악입니다.");
      return;
    }
    let failed = 0;
    for (const t of fresh) {
      try {
        await api("jobs", {
          url: t.url || "https://www.youtube.com/watch?v=" + t.id,
          title: t.title === "URL에서 가져오기" ? "" : t.title,
          artist: t.title === "URL에서 가져오기" ? "" : t.artist,
          duration: t.duration || 0,
          thumbnail: t.thumbnail,
        });
      } catch (e) {
        failed++;
        setNotice(errorText(e));
      }
    }
    if (fresh.length > failed)
      setNotice(
        agentOnline
          ? `${fresh.length - failed}곡을 PC에 저장 요청했어요.`
          : `${fresh.length - failed}곡을 대기열에 담았어요. PC 에이전트를 켜면 처리돼요.`,
      );
    await syncJobs();
  }
  async function cancel(job: Job) {
    try {
      await api(`jobs/${job.id}`, undefined, undefined, "DELETE");
      handledJobs.current.add(job.id);
      receiveRetry.current.delete(job.id);
      setJobs((old) => old.filter((j) => j.id !== job.id));
      // Leftover chunks go only when the song itself is not saved (checked in the transaction).
      await dropOrphanParts([job.video_id]);
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  async function retry(job: Job) {
    try {
      if (job.status === "failed") await api(`jobs/${job.id}/retry`, {});
      else await receive(job, true);
      await syncJobs();
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  /** Really remove the songs hidden by deleteSelected (after the 되돌리기 window, or when the app is left). */
  const commitDelete = useCallback(async () => {
    clearTimeout(pendingTimer.current);
    const ids = [...pendingDelete.current];
    if (!ids.length) return;
    // Leave the undoable set at once (so 되돌리기 can no longer race the removal), but keep
    // the songs hidden until they are really gone.
    ids.forEach((id) => {
      pendingDelete.current.delete(id);
      committingDelete.current.add(id);
    });
    try {
      await removeTracks(ids);
      plog("delete-commit", { n: ids.length });
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      ids.forEach((id) => committingDelete.current.delete(id));
      await refresh();
    }
  }, [refresh, setNotice]);
  useEffect(() => {
    const leave = () => {
      if (document.visibilityState === "hidden") void commitDelete();
    };
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", leave);
    };
  }, [commitDelete]);
  async function deleteSelected(ids: string[]) {
    try {
      // A new delete confirms the previous waiting one at once.
      await commitDelete();
      const snapshot = { q: queueRef.current, base: baseRef.current };
      if (current && ids.includes(current.id)) {
        audio.current?.pause();
        if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
        setCurrent(undefined);
        posRef.current = 0;
        savedRef.current = { ...savedRef.current, id: undefined, position: 0 };
      }
      // The Blob of a deleted record can be invalidated by iOS, so nothing is re-inserted
      // on undo: the records stay in the DB, hidden, until the timer runs out.
      ids.forEach((id) => pendingDelete.current.add(id));
      applyQueue(
        queueRef.current.filter((id) => !ids.includes(id)),
        baseRef.current.filter((id) => !ids.includes(id)),
      );
      setSelected([]);
      setSelectionMode(false);
      void refresh();
      void setSetting("player", {
        ...savedRef.current,
        queue: queueRef.current,
        base: baseRef.current,
      });
      plog("delete-pending", { n: ids.length });
      clearTimeout(pendingTimer.current);
      pendingTimer.current = setTimeout(() => void commitDelete(), 8000);
      setNotice({
        text: `${ids.length}곡을 삭제했어요`,
        action: {
          label: "되돌리기",
          run: () => {
            if (!ids.every((id) => pendingDelete.current.has(id)))
              return setNotice("이미 삭제가 끝나 되돌릴 수 없어요.");
            clearTimeout(pendingTimer.current);
            ids.forEach((id) => pendingDelete.current.delete(id));
            // Put the songs back at their old places in the queue (best effort).
            applyQueue(
              restoreRemoved(queueRef.current, snapshot.q, ids),
              restoreRemoved(baseRef.current, snapshot.base, ids),
            );
            plog("delete-undo", { n: ids.length });
            void refresh().then(persistPlayer);
            setNotice(`${ids.length}곡을 되돌렸어요`);
          },
        },
      });
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  async function saveEdit() {
    if (!edit) return;
    try {
      await updateMeta(edit.id, {
        title: edit.title.trim() || "제목 없음",
        artist: edit.artist.trim() || "알 수 없음",
        art: edit.art,
      });
      await syncCurrent(edit.id);
      setEdit(undefined);
      await refresh();
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  async function createList() {
    if (!listName.trim()) return;
    try {
      const id = crypto.randomUUID();
      await db.playlists.add({ id, name: listName.trim(), tracks: listSeed });
      setListSeed([]);
      setListName("");
      setListDialog(false);
      await refresh();
      if (listSeed.length) setNotice(listSeed.length + "곡을 재생목록에 저장했어요");
      else if (tracks.length) openPicker(id);
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  function openPicker(id: string) {
    setPicks([]);
    setPickFilter("");
    setPickFor(id);
  }
  async function addPicked() {
    const list = lists.find((l) => l.id === pickFor);
    if (!list || !picks.length) return setPickFor(null);
    try {
      await db.playlists.update(list.id, {
        tracks: [...new Set([...list.tracks, ...picks])],
      });
      setPickFor(null);
      await refresh();
      setNotice(`${picks.length}곡을 ‘${list.name}’에 담았어요.`);
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  async function changeList(list: Playlist, ids: string[]) {
    try {
      await db.playlists.update(list.id, {
        tracks: [...new Set([...list.tracks, ...ids])],
      });
      setAddToList(null);
      await refresh();
      setNotice("재생목록에 담았습니다.");
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  // 많이/최근 들은 순 sort on a snapshot, so the list does not reshuffle while a song plays.
  const playsRef = useRef(plays);
  playsRef.current = plays;
  const [playsSnap, setPlaysSnap] = useState<Record<string, PlayStat>>({});
  useEffect(() => {
    setPlaysSnap(playsRef.current);
  }, [tab, sort, activeList, ready]);
  const trackIds = useMemo(() => new Set(tracks.map((t) => t.id)), [tracks]);
  const favoriteIds = useMemo(() => new Set(favorites), [favorites]);
  const toggleFavorite = async (id: string) => {
    const next = favoriteIds.has(id) ? favorites.filter((x) => x !== id) : [...favorites, id];
    try {
      await setSetting("favorite-tracks", next);
      setFavorites(next);
      setNotice(next.includes(id) ? "즐겨찾기에 추가했어요" : "즐겨찾기에서 뺐어요");
    } catch (e) {
      setNotice(errorText(e));
    }
  };
  const active = lists.find((l) => l.id === activeList);
  const visible = useMemo(() => {
    const q = filter.toLowerCase();
    const inList = active ? new Set(active.tracks) : undefined;
    const v = tracks.filter(
      (t) =>
        (!inList || inList.has(t.id)) &&
        (active || libraryMode === "all" || (libraryMode === "favorite" ? favoriteIds.has(t.id) : !!t.trim)) &&
        `${t.title} ${t.artist}`.toLowerCase().includes(q),
    );
    sortTracks(v, sort, playsSnap, active?.tracks);
    return v;
  }, [tracks, active, filter, sort, playsSnap, libraryMode, favoriteIds]);
  // Dragging only makes sense for the saved playlist order (no filter, no selection).
  const reorderable = !!active && !filter && !selectionMode;
  // An open playlist is always a list (also while selecting or filtering).
  const gridView = libraryView === "grid" && !active;
  const listReorder = useReorder(
    "list",
    reorderable ? visible.map((t) => t.id) : [],
    (ids) => {
      if (!active) return;
      const shown = new Set(ids);
      let k = 0;
      // Songs that are in the playlist but not on this device keep their slots.
      const order = active.tracks.map((id) => (shown.has(id) ? ids[k++] : id));
      setLists((all) =>
        all.map((l) => (l.id === active.id ? { ...l, tracks: order } : l)),
      );
      void db.playlists
        .update(active.id, { tracks: order })
        .then(refresh)
        .catch((e) => {
          setNotice(errorText(e));
          void refresh();
        });
    },
  );
  const existingQueue = useMemo(
    () => queue.filter((id) => trackIds.has(id)),
    [queue, trackIds],
  );
  const upcoming = useMemo(
    () => existingQueue.slice(existingQueue.indexOf(current?.id || "") + 1),
    [existingQueue, current?.id],
  );
  const upcomingTracks = useMemo(() => {
    const byId = new Map(tracks.map((t) => [t.id, t]));
    return upcoming.map((id) => byId.get(id)).filter((t): t is Meta => !!t);
  }, [upcoming, tracks]);
  // The queue list stays fixed (every repeat mode); only the playing song is highlighted.
  const queueTracks = useMemo(() => {
    const byId = new Map(tracks.map((t) => [t.id, t]));
    return existingQueue
      .map((id) => byId.get(id))
      .filter((t): t is Meta => !!t);
  }, [existingQueue, tracks]);
  const chosenQueue = existingQueue.filter(
    (id) => id !== current?.id && queueSelection?.includes(id),
  );
  useEffect(() => { setQueueSelection(null); }, [expanded]);
  const queueReorderHook = useReorder("queue", existingQueue, queueReorder);
  // Swipe a queue row left to show its delete button (one row at a time).
  const [swipedId, setSwipedId] = useState<string>();
  useEffect(() => setSwipedId(undefined), [expanded, queueSelection]);
  const queueSwipe = useRef<{
    id: string;
    x: number;
    y: number;
    lx: number;
    ly: number;
    base: number; // 0 closed, -SWIPE_W open
    slide?: HTMLElement | null; // the row content that follows the finger
  } | null>(null);
  const SWIPE_W = 88;
  // iOS cancels the touch (touchcancel) once it claims the move for itself: a native,
  // non-passive touchmove takes clearly horizontal moves away from it.
  const upNextRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = upNextRef.current;
    if (!el) return;
    const move = (e: TouchEvent) => {
      const p = queueSwipe.current;
      const t = e.touches[0];
      if (!p || !t || e.touches.length !== 1) return;
      p.lx = t.clientX;
      p.ly = t.clientY;
      const dx = t.clientX - p.x;
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(t.clientY - p.y)) {
        if (e.cancelable) e.preventDefault();
        if (p.slide) {
          // Follow the finger, a little past the button width at most.
          const x = Math.min(0, Math.max(-SWIPE_W - 24, p.base + dx));
          p.slide.style.transition = "none";
          p.slide.style.transform = `translateX(${x}px)`;
        }
      }
    };
    el.addEventListener("touchmove", move, { passive: false });
    return () => el.removeEventListener("touchmove", move);
  }, [expanded, current?.id]);
  const swipeHandled = useRef(false);
  const queueSwipeEnd = (id: string, x: number, y: number, src: string) => {
    const p = queueSwipe.current;
    queueSwipe.current = null;
    if (!p || p.id !== id) return;
    const dx = x - p.x;
    const dy = y - p.y;
    if (p.slide) {
      // Let the CSS transition carry it from here to open or closed.
      p.slide.style.transition = "";
      p.slide.style.transform = "";
    }
    if (src === "cancel")
      plog("queue-swipe", { src, dx: Math.round(dx), dy: Math.round(dy) });
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
      swipeHandled.current = true;
      const open = id !== current?.id && p.base + dx < -SWIPE_W / 2;
      setSwipedId(open ? id : undefined);
    }
  };
  // Touch events on phones (iOS can cancel pointer events mid-gesture), pointer events for a mouse.
  const queueRowGestures = (id: string) => ({
    onTouchStart(e: React.TouchEvent) {
      if (queueSelection || e.touches.length !== 1) return;
      swipeHandled.current = false;
      const t = e.touches[0];
      queueSwipe.current = {
        id,
        x: t.clientX,
        y: t.clientY,
        lx: t.clientX,
        ly: t.clientY,
        base: swipedId === id ? -SWIPE_W : 0,
        slide:
          id === current?.id
            ? null
            : (e.currentTarget as HTMLElement).closest<HTMLElement>(".up-slide"),
      };
    },
    onTouchEnd(e: React.TouchEvent) {
      const t = e.changedTouches[0];
      if (t) queueSwipeEnd(id, t.clientX, t.clientY, "touch");
    },
    onTouchCancel() {
      // Judge from the last move seen before iOS cancelled the touch.
      const p = queueSwipe.current;
      if (p) queueSwipeEnd(id, p.lx, p.ly, "cancel");
    },
    onPointerDown(e: React.PointerEvent) {
      if (e.pointerType !== "mouse" || e.button !== 0 || queueSelection) return;
      swipeHandled.current = false;
      queueSwipe.current = {
        id,
        x: e.clientX,
        y: e.clientY,
        lx: e.clientX,
        ly: e.clientY,
        base: swipedId === id ? -SWIPE_W : 0,
      };
    },
    onPointerUp(e: React.PointerEvent) {
      if (e.pointerType === "mouse") queueSwipeEnd(id, e.clientX, e.clientY, "mouse");
    },
    onClickCapture(e: React.MouseEvent) {
      if (swipeHandled.current) {
        swipeHandled.current = false;
        e.stopPropagation();
      } else if (swipedId) {
        // A tap while a delete button is showing only closes it.
        setSwipedId(undefined);
        e.stopPropagation();
      }
    },
  });
  const pending = jobs.filter((j) =>
    ["queued", "processing", "ready"].includes(j.status),
  ).length;
  // Current song's cover colour for the mini and full player (DESIGN.md 3.3).
  const tint = useTint(current);
  // Swipe the full player down to close it (DESIGN.md §10). Only starts from the upper
  // part of the sheet while it is scrolled to the top, so the seek bar and buttons work.
  const sheetRef = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);
  const coverTouch = useRef<{ x: number; y: number } | null>(null);
  const coverTap = useRef<{ time: number; side: number } | null>(null);
  const onSheetTouchStart = (e: React.TouchEvent) => {
    const el = sheetRef.current;
    if (!el || e.touches.length !== 1) return;
    const target = e.target as HTMLElement;
    if (
      target.closest("input, select, .seek, .full-controls, .skip-row, .grip")
    )
      return;
    const y = e.touches[0].clientY;
    const top = el.getBoundingClientRect().top;
    if (el.scrollTop > 0 || y - top > el.clientHeight * 0.55) return;
    drag.current = { y, t: performance.now(), dy: 0 };
    el.style.transition = "none";
  };
  const onSheetTouchMove = (e: React.TouchEvent) => {
    const el = sheetRef.current;
    if (!el || !drag.current) return;
    const dy = Math.max(0, e.touches[0].clientY - drag.current.y);
    if (coverTouch.current && Math.abs(e.touches[0].clientX - coverTouch.current.x) > dy * 2 && dy < 50) {
      drag.current.dy = 0;
      el.style.transform = "";
      el.parentElement?.style.removeProperty("--sheet-fade");
      return;
    }
    drag.current.dy = dy;
    el.style.transform = `translateY(${dy}px)`;
    el.parentElement?.style.setProperty(
      "--sheet-fade",
      String(Math.max(0, 1 - dy / 400)),
    );
  };
  const onSheetTouchEnd = () => {
    const el = sheetRef.current;
    const d = drag.current;
    drag.current = null;
    if (!el || !d) return;
    el.style.transition = "";
    const speed = d.dy / Math.max(1, performance.now() - d.t);
    if (d.dy > 110 || (speed > 0.6 && d.dy > 30)) {
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.style.transform = "translateY(110%)";
      el.parentElement?.style.setProperty("--sheet-fade", "0");
      setTimeout(() => setExpanded(false), reduce ? 0 : 280);
    } else {
      el.style.transform = "";
      el.parentElement?.style.setProperty("--sheet-fade", "1");
    }
  };
  // 구간: the saved range applies unless the trim sheet is open for this very track.
  const editingTrim = !!trimFor && trimFor.id === current?.id;
  const rng = trackRange(current, duration);
  const enforce = rng.trimmed && !editingTrim && untrimmed !== current?.id;
  const viewStart = enforce ? rng.start : 0;
  const viewEnd = enforce ? rng.end : duration;
  const viewDur = Math.max(0, viewEnd - viewStart);
  const seekView = (v: number) => {
    if (!audio.current) return;
    audio.current.currentTime = viewStart + v;
    notePos(viewStart + v);
  };
  const cycleRepeat = () => {
    const mode = repeat === "off" ? "all" : repeat === "all" ? "one" : "off";
    setRepeat(mode);
    setNotice({ all: "전체 반복", one: "한 곡 반복", off: "반복 꺼짐" }[mode]);
  };
  const seekBy = (delta: number) => {
    const a = audio.current;
    if (!a) return;
    const end = Number.isFinite(a.duration)
      ? a.duration
      : a.currentTime + delta;
    a.currentTime = Math.min(
      Math.max(enforce ? rng.start : 0, a.currentTime + delta),
      enforce ? rng.end - 0.2 : end,
    );
    notePos(a.currentTime);
  };
  // Stop at the end point, keep out of the skipped parts and fade where the platform allows.
  const enforceRef = useRef({ enforce, start: rng.start, end: rng.end });
  enforceRef.current = { enforce, start: rng.start, end: rng.end };
  const syncPosition = useCallback(() => {
    if (!("mediaSession" in navigator)) return;
    const a = audio.current;
    if (!a || srcFor.current !== current?.id || a.readyState < 1 || a.error)
      return;
    const { enforce: on, start, end } = enforceRef.current;
    const d = on ? end - start : a.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: d,
        position: Math.min(Math.max(0, a.currentTime - (on ? start : 0)), d),
        playbackRate: a.playbackRate,
      });
    } catch {}
  }, [current?.id]);
  // A preloaded element may already have fired loadedmetadata and timeupdate.
  useEffect(syncPosition, [syncPosition, duration, viewStart, viewEnd]);
  const nextRef = useRef(next);
  nextRef.current = next;
  const advanced = useRef(false);
  const canFadeRef = useRef(true);
  /** Keep playback inside the saved range. Returns true once it moved on at the end. */
  const finishPreview = (a: HTMLAudioElement) => {
    const range = preview.current;
    if (!editingTrim || !range || (a.paused && !a.ended) || range.end <= range.start ||
        a.currentTime < range.end - 0.03) return false;
    if (range.loop) {
      const restart = a.ended;
      a.currentTime = range.start;
      if (restart) void a.play().catch(() => setNotice("재생을 눌러 주세요."));
    } else if (!a.paused) a.pause();
    return true;
  };
  const checkRange = () => {
    const a = audio.current;
    if (!a) return false;
    // 수면 타이머 (time): the screen may be locked, so this also runs from onTimeUpdate.
    const sl = sleepRef.current;
    if (sl?.mode === "time" && Date.now() >= sl.endAt) {
      stopForSleep();
      return true;
    }
    if (srcFor.current !== current?.id) return false; // handoff not rendered yet
    if (finishPreview(a)) return true;
    // Last 10 seconds fade out where the platform lets us change the volume.
    const gain =
      sl?.mode === "time" && canFadeRef.current
        ? Math.max(0, Math.min(1, (sl.endAt - Date.now()) / 10000))
        : 1;
    const { enforce: on, start, end } = enforceRef.current;
    const t = a.currentTime;
    const step = rangeStep({
      t,
      start,
      end,
      on,
      advanced: advanced.current,
      canFade: canFadeRef.current,
      gain,
    });
    advanced.current = step.advanced;
    if (step.action === "seek") a.currentTime = step.seekTo!;
    else if (step.action === "end-again")
      return true; // timeupdate can fire again before the next track loads
    else if (step.action === "end") {
      plog("range-end", { at: Math.round(t * 10) / 10, end });
      a.volume = step.volume!;
      nextRef.current(1, true);
      return true;
    } else if (step.volume !== undefined && a.volume !== step.volume)
      a.volume = step.volume;
    return false;
  };
  const checkRangeRef = useRef(checkRange);
  checkRangeRef.current = checkRange;
  // rAF only where it earns its keep: smooth fades (volume is settable) while a range applies
  // or the sleep timer is in its last 10 seconds. Everything else is checked by onTimeUpdate.
  const sleepFading =
    sleep?.mode === "time" && sleep.endAt - Date.now() <= 10000;
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    if (!playing || (!editingTrim && (!canFade || !(enforce || sleepFading)))) return;
    let raf = 0;
    // rAF gives smooth fades while visible; it stops when the screen is locked,
    // so onTimeUpdate runs the same check in the background.
    const tick = () => {
      if (checkRangeRef.current() && !editingTrim) return;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, current?.id, canFade, enforce, sleepFading, editingTrim]);
  // Without rAF the range end would only be noticed at the next timeupdate (~4 per second):
  // arm a short timer for the last moments so the song still moves on at the end point.
  const endTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(endTimer.current), []);
  const armEndTimer = (a: HTMLAudioElement) => {
    clearTimeout(endTimer.current);
    const { enforce: on, end } = enforceRef.current;
    const previewEnd = editingTrim ? preview.current?.end : undefined;
    if ((!on && !previewEnd) || a.paused) return;
    const left = ((previewEnd ?? end) - a.currentTime) / (a.playbackRate || 1);
    if (left > 0 && left < 0.8)
      endTimer.current = setTimeout(
        () => checkRangeRef.current(),
        Math.max(0, left * 1000 - 20),
      );
  };
  /**
   * Natural end with the next song armed on the spare: switch ~0.3 s before the end, while
   * this element still plays. At `ended` no element is playing, and a hidden page can lose
   * its audio session before the spare starts (silent handoffs, 12-18/12-19). `ended`
   * stays the fallback.
   */
  const earlyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(earlyTimer.current), []);
  const armEarlyHandoff = (a: HTMLAudioElement) => {
    clearTimeout(earlyTimer.current);
    const ok = () =>
      audio.current === a &&
      !a.paused &&
      !a.ended &&
      srcFor.current === current?.id &&
      !enforceRef.current.enforce &&
      !editingTrim &&
      repeat !== "one" &&
      sleepRef.current?.mode !== "track" &&
      !!spareFor.current &&
      prefetched.current?.id === spareFor.current.id &&
      nextIdRef.current() === spareFor.current.id;
    if (!ok() || !Number.isFinite(a.duration)) return;
    const left = (a.duration - a.currentTime) / (a.playbackRate || 1);
    if (left <= 0 || left > 1.5) return;
    earlyTimer.current = setTimeout(
      () => {
        if (!ok()) return;
        plog("early-end", {
          id: current?.id,
          left: Math.round((a.duration - a.currentTime) * 100) / 100,
        });
        nextRef.current(1, true);
      },
      Math.max(0, (left - 0.3) * 1000),
    );
  };
  useEffect(() => {
    if (sleep?.mode !== "time") return;
    const endAt = sleep.endAt;
    const check = () => {
      setSleepTick((n) => n + 1);
      if (Date.now() >= endAt) stopForSleep();
    };
    const t = setTimeout(check, Math.max(0, endAt - Date.now()));
    // Re-render when the last 10 seconds start (turns the fade loop on).
    const f = setTimeout(check, Math.max(0, endAt - 10000 - Date.now()));
    const iv = setInterval(check, 10000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(t);
      clearTimeout(f);
      clearInterval(iv);
      document.removeEventListener("visibilitychange", check);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sleep]);
  const chooseSleep = (v: string) => {
    if (v === "off") setSleep(null);
    else if (v === "track") setSleep({ mode: "track" });
    else {
      const min = Number(v);
      setSleep({ mode: "time", min, endAt: Date.now() + min * 60000 });
    }
    plog("sleep-set", { v });
  };
  const sleepLeft =
    sleep?.mode === "time"
      ? `${Math.max(1, Math.ceil((sleep.endAt - Date.now()) / 60000))}분 남음`
      : sleep
        ? "이 곡 끝나면"
        : "";
  /** Count one play once ~30s (or half the song) was really listened to; seek jumps do not count. */
  const countPlay = (a: HTMLAudioElement) => {
    const id = current?.id;
    if (!id) return;
    const acc = playAcc.current;
    if (acc.id !== id) {
      playAcc.current = { id, secs: 0, last: a.currentTime, counted: false };
      return;
    }
    const dt = a.currentTime - acc.last;
    acc.last = a.currentTime;
    if (dt > 0 && dt <= 2) acc.secs += dt;
    const { enforce: on, start, end } = enforceRef.current;
    const len = on ? end - start : a.duration;
    if (acc.counted || !Number.isFinite(len) || len <= 0) return;
    if (acc.secs >= Math.min(30, len / 2)) {
      acc.counted = true;
      void (async () => {
        try {
          const prev = await db.plays.get(id);
          const rec = { id, count: (prev?.count || 0) + 1, last: Date.now() };
          await db.plays.put(rec);
          setPlays((m) => ({ ...m, [id]: rec }));
          plog("play-count", { id, count: rec.count });
        } catch {}
      })();
    }
  };
  const togglePlay = () => {
    if (!playing) {
      unlockSpare();
      if (audio.current) unlocked.current.add(audio.current);
    }
    if (playing) {
      playOnLoad.current = false;
      stopStall();
      audio.current?.pause();
    } else if (
      current &&
      (loadFailed.current === current.id || audio.current?.error)
    )
      retryLoad(current.id);
    else if (current && srcFor.current !== current.id) {
      // The element still holds the previous song (or nothing): never play that one.
      playOnLoad.current = true; // the pending load starts it
    } else
      void audio.current
        ?.play()
        .catch(() => setNotice("재생할 수 없는 오디오 형식입니다."));
  };
  // Row callbacks are stable (they take ids and read the latest state through a ref), so
  // memoized rows do not re-render when only Home's other state changes.
  const rowApi = useRef({
    play: (_id: string) => {},
    edit: (_id: string) => {},
    swipe: (_id: string, _right: boolean) => {},
  });
  rowApi.current = {
    swipe: (id, right) => right ? queueInsert([id], "next") : setAddToList([id]),
    play: (id) => {
      const t = tracks.find((x) => x.id === id);
      if (t)
        startTrack(
          t,
          visible.map((v) => v.id),
        );
    },
    edit: (id) => {
      const t = tracks.find((x) => x.id === id);
      if (t) setEdit({ ...t });
    },
  };
  const onRowSwipe = useCallback((id: string, right: boolean) =>
    rowApi.current.swipe(id, right), []);
  const onRowPlay = useCallback((id: string) => rowApi.current.play(id), []);
  const onRowEdit = useCallback((id: string) => rowApi.current.edit(id), []);
  const onRowToggle = useCallback(
    (id: string) =>
      setSelected((s) =>
        s.includes(id) ? s.filter((x) => x !== id) : [...s, id],
      ),
    [],
  );
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const trackRows = (items: Meta[], offset = 0) =>
    items.map((t, n) => (
      <TrackRow
        key={t.id}
        t={t}
        no={offset + n + 1}
        current={current?.id === t.id}
        eq={current?.id === t.id && playing}
        selecting={selectionMode}
        checked={selectedSet.has(t.id)}
        onPlay={onRowPlay}
        onToggle={onRowToggle}
        onEdit={onRowEdit}
        onSwipe={onRowSwipe}
        reorder={
          reorderable
            ? {
                row: listReorder.rowProps(
                  t.id,
                  "track-row " + (current?.id === t.id ? "is-current" : ""),
                ),
                grip: listReorder.gripProps(t.id),
              }
            : undefined
        }
      />
    ));
  // 아티스트순: one block per artist, each with a header (name, count, play that artist).
  const artistGroups = useMemo(() => groupByArtist(visible), [visible]);
  const toast = notice ? (
    <div
      role="status"
      className={
        "toast" + (expanded || trimFor || (tab === "search" && selectMode) ? " over-player" : current ? " above-mini" : "")
      }
      onClick={() => setNotice("")}
    >
      <span>{notice.text}</span>
      {notice.action && (
        <button
          className="toast-action"
          onClick={(e) => {
            e.stopPropagation();
            const run = notice.action?.run;
            setNotice("");
            run?.();
          }}
        >
          {notice.action.label}
        </button>
      )}
      <X size={16} />
    </div>
  ) : null;
  if (!ready)
    return (
      <div className="splash">
        <span className="brand-mark">
          <Music2 />
        </span>
        <p>{initPhase}</p>
        <LoaderCircle className="spin" size={20} />
        {toast}
      </div>
    );
  if (!auth)
    return (
      <div className="welcome login">
        <span className="brand-mark big">
          <Headphones size={40} />
        </span>
        <h1>나만의 음악 공간</h1>
        <p>Tunely 전용 비밀번호로 열어 주세요.</p>
        <form onSubmit={login}>
          <label htmlFor="password">앱 비밀번호</label>
          <input
            autoFocus
            id="password"
            type="password"
            autoComplete="current-password"
            placeholder="비밀번호 입력"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button className="primary wide" disabled={loginBusy}>
            {loginBusy ? (
              <LoaderCircle className="spin" size={18} />
            ) : (
              <Headphones size={18} />
            )}{" "}
            Tunely 열기
          </button>
        </form>
        <small>
          로그인은 30일 동안 유지됩니다.
          <br />
          아이폰 잠금 비밀번호와 별개의 비밀번호예요.
        </small>
        {toast}
      </div>
    );
  // Events of both <audio> elements; only the active one (`audio`) is handled.
  const audioHandlers = {
    onPlay: () => setPlaying(true),
    onPlaying: () => {
      stopStall();
      setNowPlaying("playing");
      syncPosition();
      if (!pfArmed.current) {
        pfArmed.current = true;
        armPrefetch();
      }
      plog("playing", {
        id: srcFor.current,
        at: Math.round((audio.current?.currentTime || 0) * 10) / 10,
      });
    },
    onWaiting: () => {
      armStall();
      const a = audio.current;
      plog("waiting", {
        id: current?.id,
        at: a && Math.round(a.currentTime * 10) / 10,
        dur: a && Math.round(a.duration * 10) / 10,
      });
    },
    onStalled: () => {
      armStall();
      const a = audio.current;
      plog("stalled", {
        id: current?.id,
        at: a && Math.round(a.currentTime * 10) / 10,
        dur: a && Math.round(a.duration * 10) / 10,
      });
    },
    onPause: () => {
      const a = audio.current;
      stopStall();
      setNowPlaying("paused");
      if (a)
        plog("pause", {
          id: current?.id,
          at: Math.round(a.currentTime * 10) / 10,
          dur: Math.round(a.duration * 10) / 10,
          ended: a.ended,
          nearEnd:
            Number.isFinite(a.duration) && a.duration - a.currentTime < 2,
        });
      setPlaying(false);
      persistPos();
    },
    onLoadedMetadata: () => {
      const a = audio.current;
      if (!a) return;
      advanced.current = false;
      setDuration(Number.isFinite(a.duration) ? a.duration : 0);
      const loaded = srcFor.current;
      loadedId.current = loaded;
      // A late loadedmetadata of a skipped song must not use up playOnLoad/seek/range of this one.
      if (loaded !== current?.id) return;
      loadFailed.current = undefined;
      // The length goes to `meta`, so writing it never touches the playing audio record.
      if (
        current &&
        loaded === current.id &&
        !current.duration &&
        Number.isFinite(a.duration)
      )
        void updateMeta(current.id, { duration: a.duration })
          .then(() => syncCurrent(current.id))
          .then(refresh)
          .catch(() => {});
      if (seekRef.current !== null) {
        a.currentTime = seekRef.current;
        seekRef.current = null;
      }
      const r = trackRange(current, a.duration);
      if (
        r.trimmed &&
        !(trimFor && trimFor.id === current?.id) &&
        untrimmed !== current?.id &&
        (a.currentTime < r.start - 0.05 || a.currentTime >= r.end - 0.5)
      )
        a.currentTime = r.start;
      plog("loadedmetadata", {
        id: current?.id,
        dur: Math.round(a.duration * 10) / 10,
        autoplay: playOnLoad.current,
      });
      // (a handoff already called play(): keep its watchdog)
      if (!playOnLoad.current && a.paused) stopStall();
      if (playOnLoad.current) {
        playOnLoad.current = false;
        void a.play().catch((e: unknown) => {
          const err = e as { name?: string; message?: string };
          if (err?.name === "AbortError") return; // a watchdog retry swapped the source
          stopStall();
          plog("play-rejected", {
            id: current?.id,
            name: err?.name,
            msg: String(err?.message || "").slice(0, 120),
          });
          setNotice("재생 버튼을 눌러 주세요.");
        });
        stallWatch.current = true; // play() has run: the element is no longer paused
        armStall();
      }
    },
    onTimeUpdate: () => {
      const a = audio.current;
      if (!a) return;
      if (a.readyState < 1 || a.error) return;
      // Right after a handoff, until `current` catches up: not this song's range/position.
      if (srcFor.current !== current?.id) return;
      if (!checkRange()) {
        armEndTimer(a);
        armEarlyHandoff(a);
      }
      // A range end can switch the source synchronously inside checkRange.
      if (a !== audio.current || srcFor.current !== current?.id) return;
      countPlay(a);
      lastGood.current = a.currentTime;
      notePos(a.currentTime);
      if (Date.now() - lastSave.current > 15000) persistPos();
      syncPosition();
    },
    // A seek close to the end (lock screen scrubber) may get no timeupdate before `ended`.
    onSeeked: () => {
      const a = audio.current;
      if (a && srcFor.current === current?.id) armEarlyHandoff(a);
    },
    onEnded: () => {
      const a = audio.current;
      if (editingTrim && a) {
        if (a.ended && preview.current?.loop) {
          a.currentTime = preview.current.start;
          void a.play().catch(() => setNotice("재생을 눌러 주세요."));
        }
        return;
      }
      plog("ended", {
        id: current?.id,
        at: a && Math.round(a.currentTime * 10) / 10,
        dur: a && Math.round(a.duration * 10) / 10,
      });
      next(1, true);
    },
    onError: () => {
      plog("error", {
        id: current?.id,
        code: audio.current?.error?.code,
        retried: audioRetried.current,
      });
      if (!current) return;
      // The source is being swapped for another song: not an error of this one.
      if (srcFor.current !== current.id) return;
      // A stale Blob URL (see reloadAudio) looks like a format error: retry once from the DB.
      if (!audioRetried.current) {
        audioRetried.current = true;
        // The element has already lost its position; use the last saved one.
        const id = current.id;
        reloadAudio(id, { at: lastGood.current, play: true }).catch((e) => {
          loadFailed.current = id;
          setNotice(errorText(e));
        });
        return;
      }
      loadFailed.current = current.id;
      setNotice("이 오디오를 재생할 수 없습니다. 파일 형식을 확인해 주세요.");
    },
    onCanPlay: () => {
      audioRetried.current = false;
    },
  };
  const audioEvents = Object.fromEntries(
    Object.entries(audioHandlers).map(([k, h]) => [
      k,
      (e: React.SyntheticEvent<HTMLAudioElement>) => {
        const el = e.currentTarget;
        if (el === audio.current) return (h as () => void)();
        if (k === "onError" && el.error) {
          const spare = spareFor.current;
          if (!spare || el.src !== spare.url) return;
          plog("spare-error", {
            id: spare.id,
            code: el.error.code,
            retried: !!spare.retried,
          });
          if (!spare.retried) {
            spare.retried = true;
            el.load();
          }
          return;
        }
        // The spare element must never be heard: stop it if anything (e.g. iOS resuming
        // after an interruption) starts it, and log it.
        if ((k === "onPlay" || k === "onPlaying") && !el.paused) {
          plog("inactive-play", {
            ev: k,
            spare: spareFor.current?.id,
            at: Math.round(el.currentTime * 10) / 10,
          });
          el.pause();
        }
      },
    ]),
  ) as Record<
    keyof typeof audioHandlers,
    React.ReactEventHandler<HTMLAudioElement>
  >;
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="Tunely 홈">
          <span className="brand-mark">
            <Music2 size={24} />
          </span>
          Tunely<span className="beta">BETA</span>
        </a>
        <nav>
          {[
            ["library", "보관함", Library],
            ["search", "찾기", Search],
            ["playlists", "재생목록", ListMusic],
          ].map(([id, label, Icon]) => {
            const I = Icon as typeof Search;
            return (
              <button
                key={id as string}
                className={tab === id ? "nav-active" : ""}
                onClick={() => {
                  setTab(id as string);
                  setActiveList(undefined);
                  setFilter("");
                  setSelectionMode(false);
                }}
              >
                <I size={20} />
                {label as string}
                {id === "library" && (
                  <span className="nav-count">{tracks.length}</span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-lists">
          <span>재생목록</span>
          <button
            className="icon"
            aria-label="재생목록 만들기"
            onClick={() => setListDialog(true)}
          >
            <Plus size={16} />
          </button>
          {lists.map((l) => (
            <button
              key={l.id}
              onClick={() => {
                setTab("library");
                setActiveList(l.id);
                setFilter("");
              }}
            >
              <span className="list-dot" />
              {l.name}
            </button>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className="local-note">
            <span className="status-dot" />
            <div>
              <b>내 기기에 보관 중</b>
              <small>
                {bytes(tracks.reduce((n, t) => n + trackSize(t), 0))} ·{" "}
                {tracks.length}곡
              </small>
            </div>
          </div>
          <button
            className={
              "settings-link " + (tab === "settings" ? "nav-active" : "")
            }
            onClick={() => setTab("settings")}
          >
            <Settings size={19} />
            설정
          </button>
          <span className="version">Tunely {VERSION}</span>
        </div>
      </aside>
      <PullToRefresh onRefresh={pullRefresh} />
      <main>
        <header className="topbar">
          <span className="mobile-brand">
            <Music2 size={22} /> Tunely
          </span>
          <div className="topbar-right">
            {/* PC agent status; when this phone is offline the PC status is unknown. */}
            {offline ? (
              <span className="connection">
                <WifiOff size={14} /> 이 기기 오프라인
              </span>
            ) : (
              <span
                className={
                  "connection " +
                  (agentOnline ? "online" : agentOnline === false ? "off" : "")
                }
              >
                <span className="status-dot" />
                {agentOnline === undefined
                  ? "PC 확인 중"
                  : agentOnline
                    ? "PC 온라인"
                    : "PC 오프라인"}
              </span>
            )}
            {pending > 0 && (
              <button
                className="queue-link"
                aria-label={`PC 저장 대기열 ${pending}곡 보기`}
                onClick={() =>
                  document.querySelector(".queue-panel")?.scrollIntoView({
                    behavior: matchMedia("(prefers-reduced-motion: reduce)")
                      .matches
                      ? "auto"
                      : "smooth",
                    block: "start",
                  })
                }
              >
                <ArrowDownToLine size={14} /> PC 저장 {pending}
              </button>
            )}
          </div>
        </header>
        <div className="content">
          {tab === "library" && (
            <>
              {(() => {
                const kind =
                  !standalone && !hintsClosed.install
                    ? "install"
                    : persistRefused &&
                        persistent === false &&
                        !hintsClosed.persist
                      ? "persist"
                      : null;
                if (!kind) return null;
                return (
                  <div className="hint-banner" role="note">
                    <span>
                      {kind === "install"
                        ? "홈 화면에 추가해야 음악이 오래 보관돼요"
                        : "기기가 저장 공간을 자동으로 비울 수 있어요. 설정에서 보호를 요청해 주세요."}
                    </span>
                    <button
                      className="icon"
                      aria-label="안내 닫기"
                      onClick={() => {
                        setHintsClosed((h) => ({ ...h, [kind]: true }));
                        void setSetting("hint-" + kind + "-closed", true);
                      }}
                    >
                      <X size={16} />
                    </button>
                  </div>
                );
              })()}
              <div className="lib-head">
                <h1>{active?.name || "보관함"}</h1>
                <span className="lib-count">{visible.length}곡</span>
                {active && (
                  <button
                    className="secondary"
                    onClick={() => openPicker(active.id)}
                  >
                    <Plus size={16} /> 곡 추가
                  </button>
                )}
              </div>
              <label className="filter">
                <Search size={16} />
                <input
                  aria-label="라이브러리 검색"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="내 음악 검색"
                />
                {filter && <button className="icon" aria-label="검색어 지우기" onClick={() => setFilter("")}><X size={17} /></button>}
              </label>
              {!active && !selectionMode && (
                <div className="library-shortcuts">
                  <button className="chip-button" aria-pressed={libraryMode === "favorite"}
                    onClick={() => setLibraryMode(libraryMode === "favorite" ? "all" : "favorite")}>즐겨찾기</button>
                  <button className="chip-button" aria-pressed={libraryMode === "trim"}
                    onClick={() => setLibraryMode(libraryMode === "trim" ? "all" : "trim")}>구간 설정곡</button>
                  {current && <button className="text-button" onClick={() => {
                    setLibraryMode("all");
                    setFilter("");
                    requestAnimationFrame(() => document.querySelector(".content .is-current")
                      ?.scrollIntoView({ block: "center" }));
                  }}>현재 곡으로</button>}
                </div>
              )}
              <div className="lib-controls">
                {!active && (
                  <div className="view-chips" role="group" aria-label="보기">
                    <button
                      className="chip-button"
                      aria-pressed={!gridView}
                      onClick={() => changeView("list")}
                    >
                      곡
                    </button>
                    <button
                      className="chip-button"
                      aria-pressed={gridView}
                      onClick={() => changeView("grid")}
                    >
                      앨범
                    </button>
                  </div>
                )}
                <button
                  className="play-all"
                  aria-label="전체 재생"
                  disabled={!visible.length}
                  onClick={() =>
                    startTrack(
                      visible[0],
                      visible.map((t) => t.id),
                    )
                  }
                >
                  <Play size={20} fill="currentColor" />
                </button>
              </div>
              <div className="lib-sub">
                {!active && (
                  <span className="select-wrap">
                    <select
                      aria-label="정렬"
                      value={sort}
                      onChange={(e) => changeSort(e.target.value)}
                    >
                      <option value="new">최근 추가순</option>
                      <option value="old">오래된순</option>
                      <option value="title">제목순</option>
                      <option value="artist">아티스트순</option>
                      <option value="most">많이 들은 순</option>
                      <option value="recent">최근 들은 순</option>
                    </select>
                  </span>
                )}
                <button
                  className="text-button"
                  disabled={!visible.length}
                  onClick={() => startShuffled(visible.map((t) => t.id))}
                >
                  <Shuffle size={16} /> 셔플 재생
                </button>
                <button
                  className="text-button"
                  aria-pressed={selectionMode}
                  onClick={() => {
                    setSelectionMode(!selectionMode);
                    setSelected([]);
                  }}
                >
                  {selectionMode ? "취소" : "선택"}
                </button>
              </div>
              {selectionMode && (
                <div className="selection-bar">
                  <button
                    className="text-button"
                    onClick={() =>
                      setSelected(
                        selected.length === visible.length
                          ? []
                          : visible.map((t) => t.id),
                      )
                    }
                  >
                    전체 선택
                  </button>
                  <span>{selected.length}곡 선택</span>
                  <button
                    className="text-button"
                    disabled={!selected.length}
                    onClick={() => {
                      queueInsert(selected, "next");
                      setSelected([]);
                      setSelectionMode(false);
                    }}
                  >
                    다음에 재생
                  </button>
                  <button
                    className="text-button"
                    disabled={!selected.length}
                    onClick={() => {
                      queueInsert(selected, "end");
                      setSelected([]);
                      setSelectionMode(false);
                    }}
                  >
                    대기열에 추가
                  </button>
                  <button
                    className="text-button"
                    disabled={!selected.length}
                    onClick={() => setAddToList(selected)}
                  >
                    목록에 추가
                  </button>
                  {active && (
                    <button
                      className="text-button"
                      disabled={!selected.length}
                      onClick={async () => {
                        await db.playlists.update(active.id, {
                          tracks: active.tracks.filter(
                            (id) => !selected.includes(id),
                          ),
                        });
                        setSelected([]);
                        await refresh();
                      }}
                    >
                      목록에서 제거
                    </button>
                  )}
                  <button
                    className="text-button danger"
                    disabled={!selected.length}
                    onClick={() => deleteSelected(selected)}
                  >
                    <Trash2 size={14} /> 삭제
                  </button>
                </div>
              )}
              {visible.length && gridView ? (
                <div className="album-grid">
                  {visible.map((t) => (
                    <TrackCard
                      key={t.id}
                      t={t}
                      current={current?.id === t.id}
                      eq={current?.id === t.id && playing}
                      selecting={selectionMode}
                      checked={selectedSet.has(t.id)}
                      onPlay={onRowPlay}
                      onToggle={onRowToggle}
                      onEdit={onRowEdit}
                      onSwipe={onRowSwipe}
                    />
                  ))}
                </div>
              ) : visible.length ? (
                <div className="track-table">
                  {!active && sort === "artist"
                    ? artistGroups.map((g) => (
                        <div className="artist-group" key={g.artist + g.offset}>
                          <div className="artist-head">
                            <b>{g.artist}</b>
                            <span>{g.items.length}곡</span>
                            <button
                              className="icon"
                              aria-label={`${g.artist} 재생`}
                              onClick={() =>
                                startTrack(
                                  g.items[0],
                                  g.items.map((t) => t.id),
                                )
                              }
                            >
                              <Play size={18} fill="currentColor" />
                            </button>
                          </div>
                          {trackRows(g.items, g.offset)}
                        </div>
                      ))
                    : trackRows(visible)}
                </div>
              ) : (
                <div className="empty-state">
                  <span className="empty-icon">
                    <Music2 size={32} />
                  </span>
                  <h3>
                    {filter
                      ? "검색 결과가 없어요"
                      : active
                        ? "아직 담긴 곡이 없어요"
                        : "첫 번째 음악을 담아볼까요?"}
                  </h3>
                  <p>
                    {filter
                      ? "다른 제목이나 아티스트로 찾아보세요."
                      : active
                        ? tracks.length
                          ? "보관함에 저장된 곡 중에서 골라 담아 보세요."
                          : "보관함이 비어 있어요. 먼저 음악 찾기에서 곡을 저장해 주세요."
                        : "음악 찾기에서 듣고 싶은 곡을 저장해 보세요."}
                  </p>
                  {active && !filter ? (
                    <div>
                      {tracks.length ? (
                        <button
                          className="secondary"
                          onClick={() => openPicker(active.id)}
                        >
                          <Plus size={16} /> 보관함에서 고르기
                        </button>
                      ) : (
                        <button
                          className="secondary"
                          onClick={() => {
                            setActiveList(undefined);
                            setTab("search");
                          }}
                        >
                          <Search size={16} /> 음악 찾기
                        </button>
                      )}
                    </div>
                  ) : (
                    <div>
                      <button
                        className="secondary"
                        onClick={() => setTab("search")}
                      >
                        <Search size={16} /> 음악 찾기
                      </button>
                    </div>
                  )}
                </div>
              )}
              <div className="footer-note">
                <HardDrive size={14} /> 이 기기에 저장된 음악은 오프라인에서도
                재생할 수 있어요.
              </div>
            </>
          )}
          {tab === "search" && (
            <>
              <div className="section-heading">
                <h1>찾기</h1>
              </div>
              <form className="search-form" onSubmit={search}>
                <Search size={22} />
                <input
                  aria-label="YouTube 검색어 또는 URL"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="제목, 아티스트 또는 YouTube URL"
                />
                {query ? <button type="button" className="icon" aria-label="검색어 지우기"
                  onClick={() => { setQuery(""); setResults([]); setLastQuery(""); setSearched(false); setPicked([]); setSelectMode(false); searchAbort.current?.abort(); setSearching(false); setLoadingMore(false); }}>
                  <X size={17} />
                </button> : <button type="button" className="text-button" onClick={async () => {
                  try {
                    const url = (await navigator.clipboard.readText()).trim();
                    canonicalClient(url);
                    setQuery(url);
                  } catch {
                    setNotice("YouTube 주소를 복사한 뒤 검색창에 붙여 넣어 주세요.");
                  }
                }}>붙여넣기</button>}
                <button className="primary" disabled={searching || offline}>
                  {searching ? (
                    <LoaderCircle className="spin" size={18} />
                  ) : (
                    <Search size={18} />
                  )}
                  <span>검색</span>
                </button>
              </form>
              <div className="sort-chips" role="group" aria-label="검색 정렬">
                {sorts.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={searchSort === key ? "on" : ""}
                    aria-pressed={searchSort === key}
                    disabled={searching}
                    onClick={() => {
                      setSearchSort(key);
                      if (query.trim()) void search(undefined, key, 20, query);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {!query.trim() && !searching && history.length > 0 && (
                <section className="recent-searches" aria-label="최근 검색">
                  <div className="recent-head">
                    <h3>최근 검색</h3>
                    <button
                      className="text-button"
                      onClick={() => saveHistory([])}
                    >
                      모두 지우기
                    </button>
                  </div>
                  <ul className="recent-chips">
                    {history.map((h) => (
                      <li className="recent-chip" key={h}>
                        <button
                          className="recent-chip-main"
                          disabled={offline}
                          onClick={() => {
                            setQuery(h);
                            void search(undefined, searchSort, 20, h);
                          }}
                        >
                          {h}
                        </button>
                        <button
                          className="icon"
                          aria-label={`${h} 기록 삭제`}
                          onClick={() =>
                            saveHistory(history.filter((x) => x !== h))
                          }
                        >
                          <X size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <p
                className={
                  "agent-status " + (agentOnline ? "online" : "offline")
                }
              >
                <span className="dot" />
                {agentOnline === undefined
                  ? "PC 연결 상태를 확인하고 있어요."
                  : agentOnline
                    ? "PC가 연결되어 있어요. 저장하면 바로 처리돼요."
                    : "PC가 꺼져 있어요. 저장 요청은 대기열에 남았다가 PC를 켜면 처리돼요."}
              </p>
              {searching ? (
                <div className="empty-state">
                  <LoaderCircle className="spin" />
                  <p>YouTube에서 음악을 찾고 있어요.</p>
                  <button
                    className="text-button"
                    onClick={() => {
                      searchAbort.current?.abort();
                      setSearching(false);
                    }}
                  >
                    검색 취소
                  </button>
                </div>
              ) : results.length ? (
                <>
                  <div className="library-toolbar">
                    <h3>
                      검색 결과 <span>{results.length}</span>
                    </h3>
                    {selectMode ? (
                      <div className="toolbar-controls search-picks">
                        {pickedSeconds > 0 && <small>약 {bytes(pickedSeconds * 16000)} · 128 kbps 기준</small>}
                        <button
                          className="text-button"
                          onClick={() => {
                            setSelectMode(false);
                            setPicked([]);
                          }}
                        >
                          취소
                        </button>
                        <button
                          className="primary"
                          disabled={!pickedResults.length || offline}
                          onClick={() => {
                            void enqueue(
                              pickedResults,
                            );
                            setSelectMode(false);
                          }}
                        >
                          <ArrowDownToLine size={16} />
                          {pickedResults.length ? `${pickedResults.length}곡 담기` : "담기"}
                        </button>
                      </div>
                    ) : (
                      <button
                        className="secondary"
                        onClick={() => setSelectMode(true)}
                      >
                        여러 곡 선택
                      </button>
                    )}
                  </div>
                  <div className="result-grid">
                    {results.map((t) => {
                      const on = picked.includes(t.id);
                      const owned = trackIds.has(t.id);
                      const queued = queuedIds.has(t.id);
                      const art = (
                        <>
                          <Cover track={t} large />
                          {selectMode && (
                            <span className="result-check">
                              {on ? <Check size={16} /> : null}
                            </span>
                          )}
                          {!!t.duration && (
                            <span className="result-time">
                              {fmt(t.duration)}
                            </span>
                          )}
                        </>
                      );
                      return (
                        <article
                          className={"result-card " + (on ? "picked" : "")}
                          key={t.id}
                        >
                          {selectMode ? (
                            <button
                              className="result-select"
                              disabled={owned || queued}
                              aria-pressed={on}
                              onClick={() =>
                                setPicked((s) =>
                                  on
                                    ? s.filter((id) => id !== t.id)
                                    : [...s, t.id],
                                )
                              }
                              aria-label={`${t.title} 선택`}
                            >
                              {art}
                            </button>
                          ) : (
                            <div className="result-select">{art}</div>
                          )}
                          <div className="result-body">
                            <b>{t.title}</b>
                            <small>{t.artist}</small>
                            {resultMeta(t) && (
                              <small className="result-meta">
                                {resultMeta(t)}
                              </small>
                            )}
                            <button
                              className="result-add"
                              disabled={offline || owned || queued}
                              onClick={() => enqueue([t])}
                            >
                              {owned || queued ? (
                                <>
                                  <Check size={16} /> {owned ? "보관 중" : "저장 대기열"}
                                </>
                              ) : (
                                <>
                                  <ArrowDownToLine size={16} /> 담기
                                </>
                              )}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  {lastQuery && lastQuery === query.trim() &&
                    searchLimit < 60 &&
                    results.length >= searchLimit && (
                      <button
                        className="secondary wide more-results"
                        disabled={loadingMore || offline}
                        onClick={() =>
                          void search(
                            undefined,
                            searchSort,
                            searchLimit + 20,
                            lastQuery,
                          )
                        }
                      >
                        {loadingMore ? (
                          <>
                            <LoaderCircle className="spin" size={16} /> 더
                            불러오는 중…
                          </>
                        ) : (
                          `더 보기 (${searchLimit + 1}–${searchLimit + 20}번째)`
                        )}
                      </button>
                    )}
                </>
              ) : (
                <div className="empty-state">
                  <Search size={34} />
                  <h3>
                    {searched ? "검색 결과가 없어요" : "지금 듣고 싶은 소리는?"}
                  </h3>
                  <p>검색어 또는 영상 URL을 입력해 주세요.</p>
                </div>
              )}
            </>
          )}
          {tab === "playlists" && (
            <>
              <div className="section-heading">
                <h1>재생목록</h1>
                <button className="primary" onClick={() => setListDialog(true)}>
                  <Plus size={18} /> 새 목록
                </button>
              </div>
              <div className="playlist-grid">
                {lists.map((l) => {
                  const playable = l.tracks.filter((id) => trackIds.has(id));
                  const open = () => {
                    setActiveList(l.id);
                    setTab("library");
                    setFilter("");
                  };
                  return (
                    <article className="playlist-card" key={l.id}>
                      <div className="playlist-cover">
                        <button
                          className="playlist-art"
                          aria-label={`${l.name} 열기`}
                          onClick={open}
                        >
                          <ListMusic size={40} />
                        </button>
                        <button
                          className="playlist-play"
                          aria-label={`${l.name} 재생`}
                          disabled={!playable.length}
                          onClick={() => {
                            const first = tracks.find(
                              (t) => t.id === playable[0],
                            );
                            if (first) startTrack(first, playable);
                          }}
                        >
                          <Play size={20} fill="currentColor" />
                        </button>
                      </div>
                      <div className="playlist-info">
                        <button className="playlist-title" onClick={open}>
                          <b>{l.name}</b>
                          <small>{l.tracks.length}곡</small>
                        </button>
                        <button
                          className="icon"
                          aria-label={`${l.name} 메뉴`}
                          onClick={() =>
                            setListEdit({ id: l.id, name: l.name })
                          }
                        >
                          <MoreHorizontal size={18} />
                        </button>
                      </div>
                    </article>
                  );
                })}
                {!lists.length && (
                  <button
                    className="playlist-create"
                    onClick={() => setListDialog(true)}
                  >
                    <Plus size={28} />
                    <span>새 재생목록 만들기</span>
                  </button>
                )}
              </div>
            </>
          )}
          {tab === "settings" && (
            <>
              <div className="section-heading">
                <h1>설정</h1>
              </div>
              <section className="settings-section" aria-labelledby="set-look">
                <h2 id="set-look">화면</h2>
                <div className="settings-card">
                  <h3>꾸미기</h3>
                  <p>이 기기에만 저장돼요. 바로 바뀝니다.</p>
                  <div className="look-group" role="group" aria-label="화면">
                    <b>화면</b>
                    <div className="look-options">
                      {THEMES.map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={look.theme === id}
                          onClick={() => setLook({ theme: id })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
              <section className="settings-section" aria-labelledby="set-store">
                <h2 id="set-store">저장과 백업</h2>
                <div className="settings-card">
                  <HardDrive size={22} />
                  <h3>기기 저장 공간</h3>
                  <p>
                    오디오 {bytes(tracks.reduce((n, t) => n + trackSize(t), 0))}{" "}
                    · {tracks.length}곡
                  </p>
                  <div className="storage-bar">
                    <span
                      style={{
                        width: storage.quota
                          ? Math.min(
                              (storage.usage / storage.quota) * 100,
                              100,
                            ) + "%"
                          : "0%",
                      }}
                    />
                  </div>
                  <small>
                    웹 저장소 {bytes(storage.usage)} / {bytes(storage.quota)} ·
                    기기 전체 용량과 다를 수 있어요.
                  </small>
                  <div className="setting-row">
                    <div>
                      <b>저장소 자동 정리 보호</b>
                      <small>
                        {persistent
                          ? "영구 저장이 허용되어 있어요."
                          : persistent === false
                            ? "현재 영구 저장이 허용되지 않았어요."
                            : "이 브라우저에서 지원 여부를 확인하지 못했어요."}
                      </small>
                    </div>
                    <button
                      className="secondary"
                      onClick={async () => {
                        try {
                          if (navigator.storage?.persist) {
                            const ok = await navigator.storage.persist();
                            setPersistent(ok);
                            setNotice(
                              ok
                                ? "영구 저장이 허용되었습니다."
                                : "브라우저가 허용하지 않았습니다. 홈 화면에 설치 후 다시 시도해 주세요.",
                            );
                          } else
                            setNotice(
                              "이 브라우저는 영구 저장 요청을 지원하지 않습니다.",
                            );
                        } catch (e) {
                          setNotice(errorText(e));
                        }
                      }}
                    >
                      보호 요청
                    </button>
                  </div>
                </div>
                <div className="settings-card">
                  <h3>보관함 백업</h3>
                  <p>
                    곡 제목·아티스트와 재생목록만 서버에 백업해요. 음원은
                    백업하지 않아요.
                  </p>
                  <small>
                    {syncInfo.error
                      ? `백업을 서버가 받아 주지 않아요 (오류 ${syncInfo.error}). 앱을 최신으로 업데이트해 주세요.`
                      : syncInfo.pending
                        ? `서버에 반영할 변경 ${syncInfo.pending}건 · 연결되면 자동으로 보내요`
                        : syncInfo.lastSync
                          ? `마지막 백업 ${new Date(syncInfo.lastSync).toLocaleString("ko-KR")}`
                          : "아직 백업하지 않았어요."}
                  </small>
                  <div className="setting-actions">
                    <button
                      className="secondary"
                      disabled={restoreBusy || offline}
                      onClick={() => void openDevicePicker()}
                    >
                      {restoreBusy ? (
                        <LoaderCircle className="spin" size={15} />
                      ) : (
                        <ArrowDownToLine size={15} />
                      )}
                      보관함 복구
                    </button>
                  </div>
                </div>
                <div className="settings-card">
                  <h3>기기</h3>
                  <p>
                    앱을 지우기 전에 복구 코드를 메모해 두세요. 다시 설치한 뒤
                    이 코드로 보관함을 찾아요.
                  </p>
                  {devices?.device && (
                    <>
                      <div className="setting-row">
                        <div>
                          <b>{devices.device.name || "이 기기"}</b>
                          <small>
                            복구 코드 {formatCode(devices.device.code)}
                          </small>
                          <small>{deviceDetail(devices.device)}</small>
                        </div>
                      </div>
                      <div className="setting-actions">
                        <button
                          className="text-button"
                          onClick={() => void copyCode(devices.device!.code)}
                        >
                          코드 복사
                        </button>
                        <button
                          className="text-button"
                          onClick={() =>
                            setNameSheet({
                              value:
                                deviceName() ??
                                defaultDeviceName(
                                  navigator.userAgent,
                                  navigator.maxTouchPoints,
                                ),
                              first: false,
                            })
                          }
                        >
                          이름 바꾸기
                        </button>
                      </div>
                    </>
                  )}
                  {devices && !devices.device && (
                    <small>
                      복구 코드를 불러오지 못했어요. 화면을 당겨 다시
                      불러오세요.
                    </small>
                  )}
                  {devices?.legacy && (
                    <div className="setting-row">
                      <div>
                        <b>{LEGACY_LABEL}</b>
                        <small>{counts(devices.legacy)}</small>
                      </div>
                      <button
                        className="text-button danger"
                        disabled={offline}
                        onClick={() => setLegacyDelete(true)}
                      >
                        백업 지우기
                      </button>
                    </div>
                  )}
                </div>
              </section>
              <section className="settings-section" aria-labelledby="set-push">
                <h2 id="set-push">알림</h2>
                <div className="settings-card">
                  <h3>알림</h3>
                  <p>PC가 곡을 준비하거나 저장에 실패하면 알림을 보내요.</p>
                  <small>
                    {pushState === "unsupported"
                      ? "홈 화면에 추가한 Tunely(iOS 16.4 이상)에서만 켤 수 있어요."
                      : pushState === "denied"
                        ? "알림이 차단되어 있어요. iPhone 설정 > 알림 > Tunely에서 허용해 주세요."
                        : pushState === "on"
                          ? "이 기기에서 알림을 받고 있어요."
                          : "꺼져 있어요."}
                  </small>
                  {pushState !== "unsupported" && pushState !== "denied" && (
                    <div className="setting-actions">
                      {pushState === "on" ? (
                        <>
                          <button
                            className="secondary"
                            disabled={offline}
                            onClick={() =>
                              void api("push/test", {})
                                .then(() =>
                                  setNotice("테스트 알림을 보냈어요."),
                                )
                                .catch((e) => setNotice(errorText(e)))
                            }
                          >
                            테스트 알림
                          </button>
                          <button
                            className="text-button"
                            onClick={() => void disablePush()}
                          >
                            알림 끄기
                          </button>
                        </>
                      ) : (
                        <button
                          className="secondary"
                          disabled={pushState === "busy" || offline}
                          onClick={() => void enablePush()}
                        >
                          {pushState === "busy" ? (
                            <LoaderCircle className="spin" size={15} />
                          ) : null}
                          알림 켜기
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </section>
              <section className="settings-section" aria-labelledby="set-acct">
                <h2 id="set-acct">계정과 연결</h2>
                <div className="settings-card">
                  <h3>로그인 및 연결</h3>
                  <p>
                    로그인 만료:{" "}
                    {new Date(expires * 1000).toLocaleDateString("ko-KR")}
                  </p>
                  <div className="setting-actions">
                    <button
                      className="secondary"
                      onClick={async () => {
                        try {
                          const r = await api("health");
                          const d = await r.json();
                          if (d.storage === false)
                            return setHealth(
                              "서버 저장소(Supabase)에 연결할 수 없어요. 잠시 후 다시 확인해 주세요.",
                            );
                          setHealth(
                            `서버 연결됨 · yt-dlp ${d.yt_dlp} · PC 에이전트 ${d.agent_online ? "연결됨" : "꺼짐"}`,
                          );
                        } catch (e) {
                          setHealth(errorText(e));
                        }
                      }}
                    >
                      서버 연결 확인
                    </button>
                    <button
                      className="secondary"
                      disabled={loggingOutUi}
                      onClick={async () => {
                        if (loggingOut.current) return;
                        loggingOut.current = true;
                        setLoggingOutUi(true);
                        jobsAbort.current?.abort();
                        receiveAbort.current?.abort();
                        miscAbort.current?.abort();
                        try {
                          try {
                            await api("auth/logout", {});
                          } catch {
                            setNotice(
                              "서버 로그아웃에 실패했습니다. 연결 후 다시 시도해 주세요.",
                            );
                            return;
                          }
                          audio.current?.pause();
                          abort.current?.abort();
                          searchAbort.current?.abort();
                          jobsAbort.current?.abort();
                          receiveAbort.current?.abort();
                          miscAbort.current?.abort();
                          setAuth(false);
                          await setSetting("session-expiry", 0).catch(() => {});
                        } finally {
                          loggingOut.current = false;
                          setLoggingOutUi(false);
                        }
                      }}
                    >
                      <LogOut size={15} />
                      로그아웃
                    </button>
                  </div>
                  {health && <small className="health">{health}</small>}
                </div>
              </section>
              <section className="settings-section" aria-labelledby="set-info">
                <h2 id="set-info">정보</h2>
                <div className="settings-card warning-card">
                  <h3>보관에 관한 안내</h3>
                  <p>
                    iOS 저장 공간 정리, 앱·웹 데이터 삭제 시 음악과 재생목록이
                    사라질 수 있습니다. 영구 저장이 허용되어도 사용자의 삭제까지
                    막을 수는 없습니다. 원본 오디오는 별도로 보관해 주세요.
                  </p>
                  <small>Tunely {VERSION} · 개인용 MVP</small>
                  {updateReady && (
                    <button className="text-button" onClick={applyUpdate}>
                      새 버전 적용하고 다시 열기
                    </button>
                  )}
                </div>
                <div className="settings-card">
                  <h3>iPhone에 설치하기</h3>
                  <p>
                    Safari에서 공유 버튼 → ‘홈 화면에 추가’를 선택하세요.
                    <br />
                    저장된 음악은 설치한 Tunely에서 오프라인으로 재생할 수
                    있어요.
                  </p>
                  <small>
                    잠금 화면의 곡 전환은 iOS 버전에 따라 다를 수 있어요.
                  </small>
                </div>
              </section>
            </>
          )}
          {(jobs.length > 0 || jobsDown) && (
            <section className="queue-panel">
              <div className="queue-heading">
                <h3>
                  <ArrowDownToLine size={17} /> PC 저장 대기열{" "}
                  {pending > 0 && <span>{pending}곡</span>}
                </h3>
                {jobsDown ? (
                  <small className="agent-status offline" role="status">
                    <span className="dot" />
                    서버에 연결할 수 없어요
                    {jobsOkAt
                      ? ` · 마지막 확인 ${new Date(jobsOkAt).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" })}`
                      : ""}
                  </small>
                ) : (
                  <small
                    className={
                      "agent-status " + (agentOnline ? "online" : "offline")
                    }
                  >
                    <span className="dot" />
                    {agentOnline === undefined
                      ? "PC 확인 중"
                      : agentOnline
                        ? "PC 연결됨"
                        : "PC 꺼짐"}
                  </small>
                )}
              </div>
              {jobs.map((j) => {
                const failed =
                  j.status === "failed" ||
                  !!j.receiveError ||
                  !!j.transfer_error;
                const text =
                  j.transfer_error ||
                  j.receiveError ||
                  (j.status === "failed"
                    ? j.error || "처리에 실패했습니다."
                    : j.status === "queued"
                      ? agentOnline
                        ? "대기 중"
                        : "PC를 켜면 처리돼요"
                      : j.status === "processing"
                        ? `PC ${j.stage || "처리 중"}${j.progress != null ? ` · ${j.progress}%` : ""}`
                        : j.receiving
                          ? `iPhone으로 받는 중${j.receivePercent ? ` · ${j.receivePercent}%` : ""}`
                          : "전송 대기");
                return (
                  <div className="job" key={j.id}>
                    <div>
                      <b>{j.title}</b>
                      <small className={failed ? "danger" : ""}>{text}</small>
                      {j.status === "processing" && (
                        <progress max="100" value={j.progress ?? undefined} />
                      )}
                      {j.receiving && (
                        <progress max="100" value={j.receivePercent} />
                      )}
                    </div>
                    {failed && !j.transfer_error && (
                      <button
                        className="text-button"
                        disabled={offline}
                        onClick={() => void retry(j)}
                      >
                        재시도
                      </button>
                    )}
                    {j.receiving ? (
                      <LoaderCircle className="spin" size={18} />
                    ) : (
                      <button
                        className="icon"
                        aria-label={`${j.title} 저장 취소`}
                        disabled={offline}
                        onClick={() => void cancel(j)}
                      >
                        <X size={17} />
                      </button>
                    )}
                  </div>
                );
              })}
            </section>
          )}
        </div>
      </main>
      <audio
        ref={(el) => {
          elA.current = el;
          if (!audio.current) audio.current = el;
        }}
        preload="metadata"
        playsInline
        {...audioEvents}
      />
      <audio ref={elB} preload="auto" playsInline {...audioEvents} />
      {current && (
        <div className="mini-player glass glass-tint" style={tintStyle(tint)}>
          <span className="glass-rim" aria-hidden="true" />
          <button className="now-playing" onClick={() => setExpanded(true)}>
            <Cover track={current} />
            <span>
              <b>{current.title}</b>
              <small>
                {sleep && (
                  <span className="codec-badge">
                    {sleep.mode === "time"
                      ? `잠자기 ${sleepLeft.replace(" 남음", "")}`
                      : "잠자기 곡 끝"}
                  </span>
                )}
                {current.artist}
              </small>
            </span>
          </button>
          <div className="player-center">
            <PlayerControls
              size="mini"
              playing={playing}
              shuffle={shuffle}
              repeat={repeat}
              onShuffle={toggleShuffle}
              onPrev={() => next(-1)}
              onTogglePlay={togglePlay}
              onNext={() => next()}
              onRepeat={cycleRepeat}
            />
            <SeekBar
              audio={positionAudio}
              start={viewStart}
              length={viewDur}
              label="재생 위치"
              idle={idlePos}
              onSeek={seekView}
            />
          </div>
          <div className="player-extra">
            <button className="text-button" onClick={() => setExpanded(true)}>
              {speed.toFixed(2).replace(/0$/, "")}×
            </button>
            <button
              className="icon"
              aria-label="전체 플레이어 열기"
              onClick={() => setExpanded(true)}
            >
              <ChevronUp size={21} />
            </button>
          </div>
        </div>
      )}
      <nav className="mobile-nav glass glass-light" aria-label="주 메뉴">
        <span className="glass-rim" aria-hidden="true" />
        {[
          ["library", "보관함", Library],
          ["search", "찾기", Search],
          ["playlists", "목록", ListMusic],
          ["settings", "설정", Settings],
        ].map(([id, label, Icon]) => {
          const I = Icon as typeof Search;
          return (
            <button
              key={id as string}
              className={tab === id ? "active" : ""}
              aria-current={tab === id ? "page" : undefined}
              onClick={() => {
                setTab(id as string);
                setActiveList(undefined);
                setFilter("");
              }}
            >
              {tab === id && <span className="tab-pill" aria-hidden="true" />}
              <I size={22} />
              <span>{label as string}</span>
            </button>
          );
        })}
      </nav>
      {expanded && current && (
        <div className="modal-backdrop full-backdrop">
          <section
            ref={sheetRef}
            className="full-player"
            style={tintStyle(tint)}
            onTouchStart={onSheetTouchStart}
            onTouchMove={onSheetTouchMove}
            onTouchEnd={onSheetTouchEnd}
            onTouchCancel={() => {
              if (drag.current) drag.current.dy = 0;
              onSheetTouchEnd();
            }}
            role="dialog"
            aria-modal="true"
            aria-label="오디오 플레이어"
          >
            <div className="fp-hero"
              onTouchStart={(e) => {
                const t = e.touches[0];
                coverTouch.current = e.touches.length === 1 && !(e.target as Element).closest("button")
                  ? { x: t.clientX, y: t.clientY } : null;
              }}
              onTouchCancel={() => { coverTouch.current = null; }}
              onTouchEnd={(e) => {
                const start = coverTouch.current;
                coverTouch.current = null;
                if (!start) return;
                const t = e.changedTouches[0];
                const dx = t.clientX - start.x;
                const dy = t.clientY - start.y;
                if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) {
                  coverTap.current = null;
                  next(dx < 0 ? 1 : -1);
                } else if (Math.hypot(dx, dy) < 12) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const side = t.clientX < rect.left + rect.width / 2 ? -1 : 1;
                  const time = performance.now();
                  const prev = coverTap.current;
                  if (prev && prev.side === side && time - prev.time < 300) {
                    seekBy(side * 10);
                    setNotice(side === 1 ? "10초 앞으로" : "10초 뒤로");
                    coverTap.current = null;
                  } else coverTap.current = { side, time };
                }
              }}>
              <Cover track={current} large />
              <span className="grabber" aria-hidden="true" />
              <div className="fp-top">
                <button
                  className="icon glass glass-clear"
                  aria-label="플레이어 닫기"
                  onClick={() => setExpanded(false)}
                >
                  <span className="glass-rim" aria-hidden="true" />
                  <ChevronDown />
                </button>
                <span className="fp-label">지금 재생 중</span>
                <button
                  className="icon glass glass-clear"
                  aria-label="음악 정보 수정"
                  onClick={() => setEdit({ ...current })}
                >
                  <span className="glass-rim" aria-hidden="true" />
                  <MoreHorizontal />
                </button>
              </div>
            </div>
            <div className="fp-panel glass glass-dark">
              <span className="glass-rim" aria-hidden="true" />
              <h2>{current.title}</h2>
              <p>{current.artist}</p>
              {rng.trimmed && (
                <p className="trim-playing">
                  <span className="trim-stamp">구간</span>
                  {enforce ? fmt(rng.start) + "–" + fmt(rng.end) : "원곡 재생 중"}
                  <button className="text-button" onClick={() => {
                    setUntrimmed(enforce ? current.id : undefined);
                    const a = audio.current;
                    if (!enforce && a && (a.currentTime < rng.start || a.currentTime >= rng.end))
                      a.currentTime = rng.start;
                  }}>{enforce ? "원곡 듣기" : "구간 복귀"}</button>
                </p>
              )}
              <SeekBar
                audio={positionAudio}
                start={viewStart}
                length={viewDur}
                label="전체 플레이어 재생 위치"
                idle={idlePos}
                onSeek={seekView}
              />
              <PlayerControls
                size="full"
                playing={playing}
                shuffle={shuffle}
                repeat={repeat}
                onShuffle={toggleShuffle}
                onPrev={() => next(-1)}
                onTogglePlay={togglePlay}
                onNext={() => next()}
                onRepeat={cycleRepeat}
              />
              <div className="skip-row">
                <button className="text-button" style={{ order: 1 }} onClick={() => {
                  setExpanded(false);
                  setTrimFor(current);
                }}>구간 설정</button>
                <button
                  className="text-button"
                  aria-label="10초 뒤로"
                  onClick={() => seekBy(-10)}
                >
                  <RotateCcw size={16} /> 10초
                </button>
                <button
                  className="text-button"
                  style={{ order: 2 }}
                  aria-label="10초 앞으로"
                  onClick={() => seekBy(10)}
                >
                  10초 <RotateCw size={16} />
                </button>
              </div>
            </div>
            <div className="fp-pills">
              <label className="pill glass glass-clear">
                <span className="glass-rim" aria-hidden="true" />
                <span>
                  속도 <b>{speed}×</b>
                </span>
                <select
                  aria-label="재생 속도"
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                >
                  {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((s) => (
                    <option value={s} key={s}>
                      {s}×
                    </option>
                  ))}
                </select>
              </label>
              <label className="pill glass glass-clear">
                <span className="glass-rim" aria-hidden="true" />
                <span>
                  수면{" "}
                  <b>
                    {!sleep
                      ? "끄기"
                      : sleep.mode === "time"
                        ? sleepLeft.replace(" 남음", "")
                        : sleepLeft}
                  </b>
                </span>
                <select
                  aria-label="수면 타이머"
                  value={
                    !sleep
                      ? "off"
                      : sleep.mode === "track"
                        ? "track"
                        : String(sleep.min)
                  }
                  onChange={(e) => chooseSleep(e.target.value)}
                >
                  {SLEEP_OPTIONS.map(([v, label]) => (
                    <option value={v} key={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="pill glass glass-clear"
                onClick={() =>
                  sheetRef.current?.querySelector(".up-next")?.scrollIntoView({
                    behavior: matchMedia("(prefers-reduced-motion: reduce)")
                      .matches
                      ? "auto"
                      : "smooth",
                    block: "start",
                  })
                }
              >
                <span className="glass-rim" aria-hidden="true" />
                <span>
                  다음 재생 <b>{upcoming.length}곡</b>
                </span>
              </button>
            </div>
            <button
              className="secondary wide"
              onClick={() => setAddToList([current.id])}
            >
              <Plus size={16} />
              재생목록에 추가
            </button>
            {upcomingTracks[0] && <p className="next-title">다음 곡 · {upcomingTracks[0].title}</p>}
            <div className="up-next" ref={upNextRef}>
              <h3>
                대기열 <span>{existingQueue.length}곡</span>
              </h3>
              {existingQueue.length > 1 && (
                <div className="up-tools">
                  {queueSelection ? <>
                    <button onClick={() => setQueueSelection(null)}>취소</button>
                    <button disabled={!chosenQueue.length} onClick={() => {
                      queueInsert(chosenQueue, "next");
                      setQueueSelection(null);
                    }}>맨 앞으로</button>
                    <button disabled={!chosenQueue.length} onClick={() => queueRemove(chosenQueue)}>
                      {chosenQueue.length}곡 빼기
                    </button>
                  </> : <>
                    <RemainingTime audio={positionAudio} end={viewEnd} speed={speed}
                      following={upcomingTracks.reduce((sum, t) => sum + trackRange(t).length, 0)} />
                    <button onClick={() => {
                      setListSeed(existingQueue);
                      setListDialog(true);
                    }}>목록으로 저장</button>
                    <button onClick={() => setQueueSelection([])}>선택</button>
                  </>}
                </div>
              )}
              {queueTracks.map((t) => {
                const now = t.id === current.id;
                const open = swipedId === t.id;
                return (
                  <div
                    {...queueReorderHook.rowProps(
                      t.id,
                      "up-row" + (now ? " now" : "") + (open ? " swiped" : ""),
                    )}
                    key={t.id}
                  >
                    {!queueSelection && !now && (
                      <button
                        className="up-delete"
                        tabIndex={open ? 0 : -1}
                        aria-hidden={!open}
                        onClick={() => {
                          setSwipedId(undefined);
                          queueRemove([t.id]);
                        }}
                      >
                        삭제
                      </button>
                    )}
                    <div className="up-slide">
                    <button
                      className="up-main"
                      {...queueRowGestures(t.id)}
                      aria-current={now ? "true" : undefined}
                      aria-pressed={
                        queueSelection && !now
                          ? chosenQueue.includes(t.id)
                          : undefined
                      }
                      disabled={!!queueSelection && now}
                      onClick={() => {
                        if (!queueSelection) {
                          if (!now) startTrack(t);
                          return;
                        }
                        setQueueSelection(
                          chosenQueue.includes(t.id)
                            ? chosenQueue.filter((id) => id !== t.id)
                            : [...chosenQueue, t.id],
                        );
                      }}
                    >
                      {now && <small className="up-badge">지금 재생 중</small>}
                      <b>{t.title}</b>
                      <small>{t.artist}</small>
                    </button>
                    {!queueSelection && (
                      <button
                        {...queueReorderHook.gripProps(t.id)}
                        aria-label={`${t.title} 순서 바꾸기`}
                      >
                        <GripVertical size={20} />
                      </button>
                    )}
                    </div>
                  </div>
                );
              })}
              {!upcoming.length && repeat === "off" && (
                <p className="up-empty">뒤에 이어질 곡이 없어요.</p>
              )}
            </div>
          </section>
        </div>
      )}
      {edit && (
        <div className="modal-backdrop">
          <form
            className="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              void saveEdit();
            }}
            role="dialog"
            aria-modal="true"
            aria-label="음악 정보 수정"
          >
            <div className="modal-heading">
              <h2>음악 정보</h2>
              <button
                type="button"
                className="icon"
                aria-label="닫기"
                onClick={() => setEdit(undefined)}
              >
                <X />
              </button>
            </div>
            <Cover track={edit} />
            <label>
              제목
              <input
                required
                value={edit.title}
                onChange={(e) => setEdit({ ...edit, title: e.target.value })}
              />
            </label>
            <label>
              아티스트
              <input
                value={edit.artist}
                onChange={(e) => setEdit({ ...edit, artist: e.target.value })}
              />
            </label>
            <label>
              커버 이미지
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f && f.size <= 10 * 1024 ** 2)
                    setEdit({ ...edit, art: f });
                  else if (f)
                    setNotice("커버 이미지는 10MB 이하로 선택해 주세요.");
                }}
              />
            </label>
            <button
              type="button"
              className="secondary wide trim-open"
              onClick={() => {
                const t = tracks.find((x) => x.id === edit.id) || edit;
                setEdit(undefined);
                setExpanded(false);
                setTrimFor(t);
              }}
            >
              구간 설정
              {edit.trim
                ? ` · ${fmt(edit.trim.start)}–${fmt(edit.trim.end)}`
                : ""}
            </button>
            <button type="button" className="secondary wide"
              aria-pressed={favoriteIds.has(edit.id)}
              onClick={() => void toggleFavorite(edit.id)}>
              {favoriteIds.has(edit.id) ? "★ 즐겨찾기 해제" : "☆ 즐겨찾기 추가"}
            </button>
            <div className="queue-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  queueInsert([edit.id], "next");
                  setEdit(undefined);
                }}
              >
                다음에 재생
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  queueInsert([edit.id], "end");
                  setEdit(undefined);
                }}
              >
                대기열 끝에 추가
              </button>
            </div>
            <div className="dialog-actions">
              <button
                className="text-button danger"
                type="button"
                onClick={() => {
                  const id = edit.id;
                  setEdit(undefined);
                  void deleteSelected([id]);
                }}
              >
                음악 삭제
              </button>
              <button className="primary">저장</button>
            </div>
          </form>
        </div>
      )}
      {listEdit && (
        <div className="modal-backdrop">
          <div className="dialog-frame">
            <form
              className="dialog"
              onSubmit={async (e) => {
                e.preventDefault();
                const name = listEdit.name.trim();
                if (!name) return;
                try {
                  await db.playlists.update(listEdit.id, { name });
                  setListEdit(null);
                  await refresh();
                } catch (err) {
                  setNotice(errorText(err));
                }
              }}
              role="dialog"
              aria-modal="true"
              aria-label="재생목록 편집"
            >
              <div className="modal-heading">
                <h2>재생목록 편집</h2>
                <button
                  className="icon"
                  type="button"
                  aria-label="닫기"
                  onClick={() => setListEdit(null)}
                >
                  <X />
                </button>
              </div>
              <label>
                재생목록 이름
                <input
                  required
                  maxLength={100}
                  value={listEdit.name}
                  onChange={(e) =>
                    setListEdit({ ...listEdit, name: e.target.value })
                  }
                />
              </label>
              <button className="primary wide">저장</button>
              <div className="dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const l = lists.find((x) => x.id === listEdit.id);
                    setListEdit(null);
                    if (l) startShuffled(l.tracks);
                  }}
                >
                  <Shuffle size={16} /> 셔플 재생
                </button>
                <button
                  type="button"
                  className="text-button danger"
                  onClick={async () => {
                    const snapshot = await db.playlists.get(listEdit.id);
                    setListEdit(null);
                    if (!snapshot) return;
                    try {
                      await db.playlists.delete(snapshot.id);
                      if (activeList === snapshot.id) setActiveList(undefined);
                      await refresh();
                      plog("playlist-delete", { n: snapshot.tracks.length });
                      setNotice({
                        text: `‘${snapshot.name}’ 재생목록을 삭제했어요`,
                        action: {
                          label: "되돌리기",
                          run: () =>
                            void db.playlists
                              .put(snapshot)
                              .then(refresh)
                              .catch((err) => setNotice(errorText(err))),
                        },
                      });
                    } catch (err) {
                      setNotice(errorText(err));
                    }
                  }}
                >
                  <Trash2 size={16} /> 재생목록 삭제
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {listDialog && (
        <div className="modal-backdrop">
          <form
            className="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              void createList();
            }}
            role="dialog"
            aria-modal="true"
            aria-label="재생목록 만들기"
          >
            <div className="modal-heading">
              <h2>새 재생목록</h2>
              <button
                className="icon"
                type="button"
                aria-label="닫기"
                onClick={() => { setListSeed([]); setListDialog(false); }}
              >
                <X />
              </button>
            </div>
            <label>
              재생목록 이름
              <input
                autoFocus
                required
                maxLength={100}
                placeholder="예: 퇴근길에 듣는 음악"
                value={listName}
                onChange={(e) => setListName(e.target.value)}
              />
            </label>
            <button className="primary wide">만들기</button>
          </form>
        </div>
      )}
      {pickFor && (
        <div className="modal-backdrop">
          <div
            className="dialog picker"
            role="dialog"
            aria-modal="true"
            aria-label="보관함에서 곡 고르기"
          >
            <div className="modal-heading">
              <h2>보관함에서 고르기</h2>
              <button
                className="icon"
                aria-label="닫기"
                onClick={() => setPickFor(null)}
              >
                <X />
              </button>
            </div>
            <input
              aria-label="보관함 검색"
              placeholder="제목이나 아티스트로 찾기"
              value={pickFilter}
              onChange={(e) => setPickFilter(e.target.value)}
            />
            <div className="picker-list">
              {tracks
                .filter((t) =>
                  `${t.title} ${t.artist}`
                    .toLowerCase()
                    .includes(pickFilter.toLowerCase()),
                )
                .sort((a, b) => b.added - a.added)
                .map((t) => {
                  const inList = !!lists
                    .find((l) => l.id === pickFor)
                    ?.tracks.includes(t.id);
                  const on = inList || picks.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      className={"pick-row " + (on ? "on" : "")}
                      disabled={inList}
                      onClick={() =>
                        setPicks((s) =>
                          s.includes(t.id)
                            ? s.filter((x) => x !== t.id)
                            : [...s, t.id],
                        )
                      }
                    >
                      <Cover track={t} />
                      <span>
                        <b>{t.title}</b>
                        <small>{inList ? "이미 담김" : t.artist}</small>
                      </span>
                      <span className="pick-check">
                        {on && <Check size={14} />}
                      </span>
                    </button>
                  );
                })}
              {!tracks.length && <p>보관함에 저장된 곡이 없어요.</p>}
            </div>
            <button
              className="primary wide"
              disabled={!picks.length}
              onClick={() => void addPicked()}
            >
              {picks.length ? `${picks.length}곡 담기` : "곡을 선택하세요"}
            </button>
          </div>
        </div>
      )}
      {nameSheet && (
        <div className="modal-backdrop">
          <div className="dialog-frame">
            <form
              className="dialog"
              onSubmit={(e) => {
                e.preventDefault();
                void saveDeviceName();
              }}
              role="dialog"
              aria-modal="true"
              aria-label="이 기기 이름"
            >
              <div className="modal-heading">
                <h2>이 기기 이름</h2>
                <button
                  className="icon"
                  type="button"
                  aria-label="닫기"
                  onClick={() => {
                    if (nameSheet.first) setNameAsked();
                    setNameSheet(null);
                  }}
                >
                  <X />
                </button>
              </div>
              <p>
                앱을 다시 설치할 때 이 이름으로 내 보관함을 찾아요. 나중에
                설정에서 바꿀 수 있어요.
              </p>
              <label>
                이름
                <input
                  required
                  maxLength={40}
                  autoFocus
                  value={nameSheet.value}
                  onChange={(e) =>
                    setNameSheet({ ...nameSheet, value: e.target.value })
                  }
                />
              </label>
              <button
                className="primary wide"
                disabled={restoreBusy || offline || !nameSheet.value.trim()}
              >
                저장
              </button>
              {nameSheet.first && (
                <div className="dialog-actions">
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => {
                      setNameAsked();
                      setNameSheet(null);
                    }}
                  >
                    나중에
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}
      {devicePicker && (
        <div className="modal-backdrop">
          <div
            className="dialog picker"
            role="dialog"
            aria-modal="true"
            aria-label="복구할 기기 고르기"
          >
            <div className="modal-heading">
              <h2>복구할 기기</h2>
              <button
                className="icon"
                aria-label="닫기"
                onClick={() => setDevicePicker(null)}
              >
                <X />
              </button>
            </div>
            <p className="restore-summary">
              복구할 보관함을 골라 주세요. 다시 설치했다면 복구 코드를
              입력하세요.
            </p>
            <div className="picker-list">
              <button
                className="pick-row"
                disabled={restoreBusy}
                onClick={() =>
                  void chooseSource({
                    kind: "self",
                    label: "이 기기",
                    last_seen: null,
                  })
                }
              >
                <span>
                  <b>이 기기</b>
                  <small>
                    {devices?.device
                      ? deviceDetail(devices.device)
                      : "아직 백업이 없어요."}
                  </small>
                </span>
              </button>
              {devices?.legacy && (
                <button
                  className="pick-row"
                  disabled={restoreBusy}
                  onClick={() =>
                    void chooseSource({
                      kind: "legacy",
                      label: LEGACY_LABEL,
                      last_seen: null,
                    })
                  }
                >
                  <span>
                    <b>{LEGACY_LABEL}</b>
                    <small>{counts(devices.legacy)}</small>
                  </span>
                </button>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void findByCode();
              }}
            >
              <label htmlFor="code-input">복구 코드</label>
              <span className="code-find">
                <input
                  id="code-input"
                  value={devicePicker.code}
                  placeholder="XXXX-XXXX"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={20}
                  aria-invalid={devicePicker.error ? true : undefined}
                  aria-describedby={
                    devicePicker.error ? "code-error" : undefined
                  }
                  onChange={(e) =>
                    setDevicePicker({ code: e.target.value, error: "" })
                  }
                />
                <button
                  className="secondary"
                  disabled={restoreBusy || offline || !devicePicker.code.trim()}
                >
                  {restoreBusy ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : null}
                  찾기
                </button>
              </span>
              {devicePicker.error && (
                <p id="code-error" className="code-error" role="alert">
                  {devicePicker.error}
                </p>
              )}
            </form>
          </div>
        </div>
      )}
      {legacyDelete && (
        <div className="modal-backdrop">
          <div className="dialog-frame">
            <div
              className="dialog"
              role="dialog"
              aria-modal="true"
              aria-label="백업 지우기"
            >
              <div className="modal-heading">
                <h2>백업 지우기</h2>
              </div>
              <p>
                ‘{LEGACY_LABEL}’을 지울까요? 기기 안의 음악은 지워지지 않아요.
              </p>
              <button
                className="primary wide"
                disabled={restoreBusy || offline}
                onClick={() => void deleteLegacy()}
              >
                백업 지우기
              </button>
              <div className="dialog-actions">
                <button
                  className="text-button"
                  onClick={() => setLegacyDelete(false)}
                >
                  취소
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {restore && (
        <div className="modal-backdrop">
          <div
            className="dialog picker"
            role="dialog"
            aria-modal="true"
            aria-label="보관함 복구"
          >
            <div className="modal-heading">
              <h2>보관함 복구</h2>
              <button
                className="icon"
                aria-label="닫기"
                onClick={() => setRestore(null)}
              >
                <X />
              </button>
            </div>
            <p className="restore-summary">
              백업된 {restore.total}곡 중 이 기기에 없는 곡{" "}
              {restore.tracks.length}개
              {restore.playlists.length
                ? ` · 없는 재생목록 ${restore.playlists.length}개`
                : ""}
              . 고른 곡은 PC가 다시 내려받아 보내요.
            </p>
            {restore.tracks.length > 0 && (
              <button
                className="text-button"
                onClick={() =>
                  setRestorePicks(
                    restorePicks.length === restore.tracks.length
                      ? []
                      : restore.tracks.map((t) => t.video_id),
                  )
                }
              >
                {restorePicks.length === restore.tracks.length
                  ? "모두 해제"
                  : "모두 선택"}
              </button>
            )}
            <div className="picker-list">
              {restore.tracks.map((t) => {
                const on = restorePicks.includes(t.video_id);
                return (
                  <button
                    key={t.video_id}
                    className={"pick-row " + (on ? "on" : "")}
                    onClick={() =>
                      setRestorePicks((s) =>
                        s.includes(t.video_id)
                          ? s.filter((x) => x !== t.video_id)
                          : [...s, t.video_id],
                      )
                    }
                  >
                    <Cover
                      track={{
                        id: t.video_id,
                        thumbnail: `https://i.ytimg.com/vi/${t.video_id}/hqdefault.jpg`,
                      }}
                    />
                    <span>
                      {/* Rows recovered from server logs have no title yet; it is filled in when the song arrives. */}
                      <b>{t.title || "제목 미확인 · 받으면 채워져요"}</b>
                      <small>
                        {[
                          t.artist,
                          t.duration ? fmt(t.duration) : "",
                          t.title ? "" : t.video_id,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <span className="pick-check">
                      {on && <Check size={14} />}
                    </span>
                  </button>
                );
              })}
              {!restore.tracks.length && (
                <p>
                  {restore.total
                    ? "백업된 곡이 모두 이 기기에 있어요."
                    : "아직 백업된 곡이 없어요."}
                </p>
              )}
            </div>
            <button
              className="primary wide"
              disabled={
                restoreBusy ||
                offline ||
                (!restorePicks.length && !restore.playlists.length)
              }
              onClick={() => void runRestore()}
            >
              {restorePicks.length
                ? `${restorePicks.length}곡 다시 받기${restore.playlists.length ? " · 재생목록 복구" : ""}`
                : restore.playlists.length
                  ? "재생목록만 복구"
                  : "복구할 항목이 없어요"}
            </button>
          </div>
        </div>
      )}
      {deviceWarn && (
        <div className="modal-backdrop">
          <div className="dialog-frame">
            <div
              className="dialog"
              role="dialog"
              aria-modal="true"
              aria-label="기기 이어받기"
            >
              <div className="modal-heading">
                <h2>{deviceWarn.label}</h2>
              </div>
              <p>
                이 기기가 아직 사용 중일 수 있어요. 이어받으면 두 앱이 같은
                보관함을 함께 고치게 돼요.
              </p>
              <button
                className="primary wide"
                disabled={restoreBusy}
                onClick={() => void runRestore(true)}
              >
                그래도 이어받기
              </button>
              <div className="dialog-actions">
                <button
                  className="text-button"
                  onClick={() => setDeviceWarn(null)}
                >
                  취소
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {trimFor && (
        <TrimSheet
          track={trimFor}
          preview={preview}
          playing={playing}
          pause={() => audio.current?.pause()}
          fullDuration={
            trimFor.id === current?.id && duration ? duration : trimFor.duration
          }
          isCurrent={trimFor.id === current?.id}
          audio={positionAudio}
          idle={idlePos}
          canFade={canFade}
          onPlayFrom={(sec) => {
            if (trimFor.id === current?.id && audio.current) {
              audio.current.currentTime = sec;
              notePos(sec);
              void audio.current.play().catch(() => {});
            } else {
              seekRef.current = sec;
              playOnLoad.current = true;
              if (!queueRef.current.includes(trimFor.id))
                applyQueue(
                  [trimFor.id, ...queueRef.current],
                  [trimFor.id, ...baseRef.current],
                );
              posRef.current = sec;
              setCurrent(trimFor);
            }
          }}
          onSeek={(sec) => {
            if (audio.current) audio.current.currentTime = sec;
            notePos(sec);
          }}
          onSave={async (range) => {
            try {
              const trim = range
                ? {
                    start: Math.round(range.start * 10) / 10,
                    end: Math.round(range.end * 10) / 10,
                  }
                : undefined;
              await updateMeta(trimFor.id, { trim });
              // The playing record gets the new range before anything else reads it.
              const fresh = await getMeta(trimFor.id);
              if (fresh) setCurrent((c) => (c?.id === fresh.id ? fresh : c));
              await refresh();
              setNotice(
                trim
                  ? `구간을 저장했어요 (${preciseTime(trim.start)}–${preciseTime(trim.end)}).`
                  : "구간을 없앴어요. 처음부터 끝까지 재생해요.",
              );
              setUntrimmed(undefined);
              setTrimFor(undefined);
            } catch (e) {
              setNotice(errorText(e));
            }
          }}
          onPeaksSaved={() => {
            void syncCurrent(trimFor.id);
            void refresh();
          }}
          onClose={() => setTrimFor(undefined)}
        />
      )}
      {addToList && (
        <div className="modal-backdrop">
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label="재생목록 선택"
          >
            <div className="modal-heading">
              <h2>재생목록에 추가</h2>
              <button
                className="icon"
                aria-label="닫기"
                onClick={() => setAddToList(null)}
              >
                <X />
              </button>
            </div>
            {lists.map((l) => (
              <button
                key={l.id}
                className="list-choice"
                onClick={() => void changeList(l, addToList)}
              >
                <ListMusic size={19} />
                {l.name}
                <Plus size={17} />
              </button>
            ))}
            {!lists.length && <p>먼저 재생목록을 만들어 주세요.</p>}
            <button
              className="secondary wide"
              onClick={() => {
                setListSeed(addToList);
                setAddToList(null);
                setListDialog(true);
              }}
            >
              새 재생목록
            </button>
          </div>
        </div>
      )}
      {toast}
    </div>
  );
}
