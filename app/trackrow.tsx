"use client";
/**
 * One song row of the library list. Memoized: a row re-renders only when its own song,
 * number, playing/selection state or (in reorder mode) drag props change, so a refresh or
 * a play/pause does not rebuild hundreds of rows. Callbacks must be stable and take ids.
 */
import { memo, type CSSProperties } from "react";
import type { Meta } from "./db";
import { Cover } from "./cover";
import { GripVertical, MoreHorizontal } from "./icons";
import { fmt } from "./lib/format.ts";
import { trackRange } from "./lib/range.ts";

type Attrs = {
  className: string;
  style?: CSSProperties;
  [k: `data-${string}`]: string | undefined;
};
type GripAttrs = Record<string, unknown>;

export type TrackRowProps = {
  t: Meta;
  /** 1-based position in the list. */
  no: number;
  current: boolean;
  /** The current song is playing right now (shows the equalizer). */
  eq: boolean;
  selecting: boolean;
  checked: boolean;
  onPlay: (id: string) => void;
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
  /** Reorder mode only (changes every render while it is on, so such rows always render). */
  reorder?: { row: Attrs; grip: GripAttrs };
};

const sameArt = (a?: Blob, b?: Blob) =>
  a === b || (!!a && !!b && a.size === b.size && a.type === b.type);

/** Fields a row shows or plays from; a refresh builds new objects with the same values. */
const sameMeta = (a: Meta, b: Meta) =>
  a === b ||
  (a.id === b.id &&
    a.title === b.title &&
    a.artist === b.artist &&
    a.duration === b.duration &&
    a.codec === b.codec &&
    a.thumbnail === b.thumbnail &&
    a.trim?.start === b.trim?.start &&
    a.trim?.end === b.trim?.end &&
    sameArt(a.art, b.art));

/** Three bars shown while the song plays (DESIGN.md 8: 재생 중 이퀄라이저). */
function Equalizer() {
  return (
    <span className="equalizer" role="img" aria-label="재생 중">
      <i />
      <i />
      <i />
    </span>
  );
}

function Row({
  t,
  no,
  current,
  eq,
  selecting,
  checked,
  onPlay,
  onToggle,
  onEdit,
  reorder,
}: TrackRowProps) {
  const row = reorder?.row ?? {
    className: "track-row " + (current ? "is-current" : ""),
  };
  return (
    <div {...row}>
      {selecting ? (
        <input
          aria-label={`${t.title} 선택`}
          type="checkbox"
          checked={checked}
          onChange={() => onToggle(t.id)}
        />
      ) : (
        <span className="row-no">
          {String(no).padStart(2, "0")}
        </span>
      )}
      <button
        className="track-main"
        onClick={() => (selecting ? onToggle(t.id) : onPlay(t.id))}
      >
        <Cover track={t} />
        <span>
          <b>
            {eq && <Equalizer />}
            {t.title}
          </b>
          <small>
            {t.codec === "aac" && (
              <span
                className="codec-badge"
                title="YouTube AAC 음원을 변환 없이 저장"
              >
                AAC 원본
              </span>
            )}
            {t.artist}
          </small>
        </span>
      </button>
      <span className="track-duration">
        {t.trim && <span className="codec-badge">구간</span>}
        {fmt(t.trim ? trackRange(t).length : t.duration)}
      </span>
      <button
        className="icon subtle"
        aria-label={`${t.title} 수정`}
        onClick={() => onEdit(t.id)}
      >
        <MoreHorizontal size={20} />
      </button>
      {reorder && (
        <button {...reorder.grip} aria-label={`${t.title} 순서 바꾸기`}>
          <GripVertical size={20} />
        </button>
      )}
    </div>
  );
}

export const TrackRow = memo(
  Row,
  (a, b) =>
    !a.reorder &&
    !b.reorder &&
    a.no === b.no &&
    a.current === b.current &&
    a.eq === b.eq &&
    a.selecting === b.selecting &&
    a.checked === b.checked &&
    a.onPlay === b.onPlay &&
    a.onToggle === b.onToggle &&
    a.onEdit === b.onEdit &&
    sameMeta(a.t, b.t),
);

export type TrackCardProps = Omit<TrackRowProps, "no" | "reorder">;

function Card({
  t,
  current,
  eq,
  selecting,
  checked,
  onPlay,
  onToggle,
  onEdit,
}: TrackCardProps) {
  return (
    <div className={"album-card " + (current ? "is-current" : "")}>
      <button
        className="album-main"
        onClick={() => (selecting ? onToggle(t.id) : onPlay(t.id))}
      >
        <Cover track={t} large />
        <b>
          {eq && <Equalizer />}
          {t.title}
        </b>
        <small>
          {t.trim && <span className="codec-badge">구간</span>}
          {t.artist}
        </small>
      </button>
      {selecting ? (
        <input
          className="album-check"
          aria-label={`${t.title} 선택`}
          type="checkbox"
          checked={checked}
          onChange={() => onToggle(t.id)}
        />
      ) : (
        <button
          className="icon subtle album-more"
          aria-label={`${t.title} 수정`}
          onClick={() => onEdit(t.id)}
        >
          <MoreHorizontal size={20} />
        </button>
      )}
    </div>
  );
}

export const TrackCard = memo(
  Card,
  (a, b) =>
    a.current === b.current &&
    a.eq === b.eq &&
    a.selecting === b.selecting &&
    a.checked === b.checked &&
    a.onPlay === b.onPlay &&
    a.onToggle === b.onToggle &&
    a.onEdit === b.onEdit &&
    sameMeta(a.t, b.t),
);
