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

export function preciseTime(seconds: number) {
  const ticks = Math.round(Math.max(0, seconds) * 10);
  return fmt(ticks / 10) + "." + (ticks % 10);
}

// Keep the time under the finger fixed when switching to the fine scale.
export function dragTime(
  e: React.PointerEvent<HTMLElement>,
  width: number,
  duration: number,
  initial: number,
  move: (value: number, fine: boolean) => void,
  finish: (value: number | null) => void,
  waveLeft?: number,
) {
  if (!e.isPrimary || e.button !== 0 || !duration || !width) return;
  e.preventDefault();
  const target = e.currentTarget;
  const id = e.pointerId;
  target.setPointerCapture(id);
  let anchor = e.clientX;
  let x = anchor;
  let origin = initial;
  let value = initial;
  let fine = false;
  const update = () => {
    const span = fine ? Math.min(20, duration) : duration;
    value = Math.max(0, Math.min(duration, origin + (x - anchor) * span / width));
    move(value, fine);
  };
  let edgeTimer: number | undefined;
  const timer = window.setTimeout(() => {
    if (!target.isConnected) return;
    fine = true;
    anchor = x;
    origin = value;
    update();
  }, 500);
  const change = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    x = ev.clientX;
    if (Math.abs(x - anchor) > 4) clearTimeout(timer);
    update();
    if (!fine || waveLeft === undefined) return;
    clearInterval(edgeTimer);
    const side = x < waveLeft + 12 ? -1 : x > waveLeft + width - 12 ? 1 : 0;
    if (side) edgeTimer = window.setInterval(() => {
      if (!target.isConnected || value === (side < 0 ? 0 : duration)) {
        clearInterval(edgeTimer);
        return;
      }
      origin += side * 0.1;
      update();
    }, 50);
  };
  const stop = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    clearTimeout(timer);
    clearInterval(edgeTimer);
    target.removeEventListener("pointermove", change);
    target.removeEventListener("pointerup", stop);
    target.removeEventListener("pointercancel", stop);
    target.removeEventListener("lostpointercapture", stop);
    finish(ev.type === "pointerup" && target.isConnected ? value : null);
  };
  target.addEventListener("pointermove", change);
  target.addEventListener("pointerup", stop);
  target.addEventListener("pointercancel", stop);
  target.addEventListener("lostpointercapture", stop);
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
  const [preview, setPreview] = useState<number | null>(null);
  const [fine, setFine] = useState(false);
  const at = preview ?? Math.min(length, Math.max(0, pos - start));
  const seek = (value: number) => {
    onSeek(value);
    setPos(start + value);
  };
  return (
    <div className="seek">
      <span className="seek-cur">{fmt(at)}</span>
      <div className="seek-bar">
        {preview !== null && (
          <output className="seek-preview">
            {fine ? "정밀 " : ""}{preciseTime(at)}
          </output>
        )}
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
          onPointerDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const thumb = rect.width * at / length;
            const initial = Math.abs(x - thumb) < 16 ? at :
              Math.min(length, Math.max(0, length * x / rect.width));
            dragTime(e, rect.width, length, initial, (v, zoom) => {
              setFine(zoom);
              setPreview(v);
            }, (v) => {
              setPreview(null);
              setFine(false);
              if (v !== null) seek(v);
            });
            if (e.isPrimary && e.button === 0 && length) setPreview(initial);
          }}
          onChange={(e) => {
            if (preview === null) seek(Number(e.target.value));
          }}
        />
      </div>
      <span className="seek-len">{fmt(length)}</span>
    </div>
  );
}
