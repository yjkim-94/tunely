"use client";
/**
 * Playback position UI that subscribes to the <audio> element itself, so a time update
 * re-renders only the seek bar and not the whole screen (Home keeps no `position` state).
 * While the page is hidden nothing is rendered; the position is read again on return.
 */
import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import { fmt } from "./lib/format.ts";

const EVENTS = [
  "timeupdate",
  "seeking",
  "seeked",
  "loadstart",
  "loadedmetadata",
  "durationchange",
  "emptied",
] as const;

type AudioRef = RefObject<HTMLAudioElement | null>;

/**
 * Current time of the audio element. `idle` is used while nothing is loaded yet
 * (readyState 0), e.g. the saved position right after the app opens.
 */
export function useAudioPosition(
  audio: AudioRef,
  idle: () => number = () => 0,
): [number, (v: number) => void] {
  const [pos, setPos] = useState(() => {
    const a = audio.current;
    return a && a.readyState >= 1 ? a.currentTime : idle();
  });
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const read = () => setPos(a.readyState >= 1 ? a.currentTime : idle());
    const tick = () => {
      if (!document.hidden) read();
    };
    read();
    for (const ev of EVENTS) a.addEventListener(ev, tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      for (const ev of EVENTS) a.removeEventListener(ev, tick);
      document.removeEventListener("visibilitychange", tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audio]);
  return [pos, setPos];
}

/** Time labels + range input shared by the mini and the full player. */
export function SeekBar({
  audio,
  start,
  length,
  label,
  idle,
  onSeek,
}: {
  audio: AudioRef;
  /** Seconds of the element that count as 0 (the range start while a range applies). */
  start: number;
  /** Length of the visible part in seconds. */
  length: number;
  label: string;
  idle?: () => number;
  /** Move the element to `start + v` (the caller owns what else that implies). */
  onSeek: (v: number) => void;
}) {
  const [pos, setPos] = useAudioPosition(audio, idle);
  const at = Math.min(length, Math.max(0, pos - start));
  return (
    <div className="seek">
      <span className="seek-cur">{fmt(at)}</span>
      <div className="seek-bar">
        <span
          className="seek-fill"
          aria-hidden="true"
          style={
            {
              "--pct": `${length ? Math.min(100, (at / length) * 100) : 0}%`,
            } as CSSProperties
          }
        />
        <input
          aria-label={label}
          type="range"
          min="0"
          max={length || 1}
          step="0.1"
          value={at}
          onChange={(e) => {
            const v = Number(e.target.value);
            onSeek(v);
            setPos(start + v);
          }}
        />
      </div>
      <span className="seek-len">{fmt(length)}</span>
    </div>
  );
}
