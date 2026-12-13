"use client";
/** Shuffle / previous / play / next / repeat, shared by the mini and the full player. */
import {
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from "./icons";

export type RepeatMode = "off" | "all" | "one";

const LABELS = {
  mini: {
    shuffle: "셔플",
    prev: "이전 곡",
    next: "다음 곡",
    repeat: "반복",
  },
  full: {
    shuffle: "셔플 전환",
    prev: "이전 음악",
    next: "다음 음악",
    repeat: "반복 전환",
  },
} as const;

// Icon sizes: [shuffle/repeat, skip, play]
const SIZES = { mini: [22, 20, 20], full: [26, 28, 26] } as const;

export function PlayerControls({
  size,
  playing,
  shuffle,
  repeat,
  onShuffle,
  onPrev,
  onTogglePlay,
  onNext,
  onRepeat,
}: {
  size: "mini" | "full";
  playing: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  onShuffle: () => void;
  onPrev: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onRepeat: () => void;
}) {
  const L = LABELS[size];
  const [toggleSize, skipSize, playSize] = SIZES[size];
  // The mini player hides the two toggles on narrow screens (`optional`).
  const opt = size === "mini" ? "optional " : "";
  return (
    <div className={size === "mini" ? "play-controls" : "full-controls"}>
      <button
        className={"icon " + opt + (shuffle ? "active" : "")}
        aria-label={L.shuffle}
        aria-pressed={shuffle}
        onClick={onShuffle}
      >
        <Shuffle size={toggleSize} />
        {shuffle && <span className="stamp">ON</span>}
      </button>
      <button className="icon" aria-label={L.prev} onClick={onPrev}>
        <SkipBack size={skipSize} />
      </button>
      <button
        className="play-button"
        aria-label={playing ? "일시정지" : "재생"}
        onClick={onTogglePlay}
      >
        {playing ? (
          <Pause size={playSize} fill="currentColor" />
        ) : (
          <Play size={playSize} fill="currentColor" />
        )}
      </button>
      <button className="icon" aria-label={L.next} onClick={onNext}>
        <SkipForward size={skipSize} />
      </button>
      <button
        className={"icon " + opt + (repeat !== "off" ? "active" : "")}
        aria-label={L.repeat}
        aria-pressed={repeat !== "off"}
        onClick={onRepeat}
      >
        {repeat === "one" ? (
          <Repeat1 size={toggleSize} />
        ) : (
          <Repeat size={toggleSize} />
        )}
        {repeat !== "off" && (
          <span className="stamp">{repeat === "one" ? "1곡" : "ON"}</span>
        )}
      </button>
    </div>
  );
}
