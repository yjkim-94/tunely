"use client";
/**
 * 구간 설정 sheet (DESIGN.md §8.6). The file is never cut; only start/end seconds are
 * stored on the track. While this sheet is open for the playing track, the player
 * ignores the saved range so the whole file can be scrubbed.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { updateMeta, trackAudio, type Meta } from "./db";
import { Cover } from "./cover";
import { dragTime, preciseTime as fmt, useAudioPosition } from "./seekbar";
import { Play, X } from "./icons";

const MIN_LENGTH = 5;
const PHONE_PEAKS_MAX = 10 * 60; // decode on the phone only up to 10 minutes (memory)
const PEAKS_SAMPLE_RATE = 8000; // peaks need no fidelity; decode small
const BUCKETS = 300;

async function phonePeaks(t: Meta, buckets = BUCKETS): Promise<number[] | undefined> {
  const blob = await trackAudio(t.id);
  const data = await blob.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, PEAKS_SAMPLE_RATE);
  const buf = await ctx.decodeAudioData(data);
  const ch = buf.getChannelData(0);
  const out: number[] = [];
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor(b * ch.length / buckets);
    const to = Math.floor((b + 1) * ch.length / buckets);
    let sum = 0;
    for (let i = from; i < to; i += 8) sum += Math.abs(ch[i]);
    out.push(sum / Math.max(1, (to - from) / 8));
  }
  const top = Math.max(...out) || 1;
  return out.map((v) => Math.round((v / top) * 100));
}

export function TrimSheet({
  track,
  fullDuration,
  isCurrent,
  audio,
  idle,
  canFade,
  playing,
  pause,
  preview,
  onPlayFrom,
  onSeek,
  onSave,
  onPeaksSaved,
  onClose,
}: {
  track: Meta;
  fullDuration: number;
  isCurrent: boolean;
  /** The player element; the sheet follows its time itself (Home keeps no position state). */
  audio: RefObject<HTMLAudioElement | null>;
  /** Position to show while the element has nothing loaded yet. */
  idle?: () => number;
  canFade: boolean;
  playing: boolean;
  pause: () => void;
  preview: React.RefObject<{ start: number; end: number; loop: boolean } | null>;
  onPlayFrom: (seconds: number) => void;
  onSeek: (seconds: number) => void;
  onSave: (range: { start: number; end: number } | undefined) => void;
  onPeaksSaved?: () => void;
  onClose: () => void;
}) {
  const dur = fullDuration;
  const [position] = useAudioPosition(audio, idle);
  const [range, setRange] = useState({
    start: track.trim?.start ?? 0,
    end: Math.min(track.trim?.end ?? dur, dur || Infinity),
  });
  const [previous, setPrevious] = useState<typeof range>();
  const [loop, setLoop] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [detail, setDetail] = useState<number[]>();
  const requested = useRef(false);
  const span = zoom === null ? dur : Math.min(20, dur);
  const offset = zoom ?? 0;
  useEffect(() => {
    if (zoom === null || requested.current || dur > PHONE_PEAKS_MAX) return;
    requested.current = true;
    void phonePeaks(track, Math.ceil(dur * 20)).then(setDetail).catch(() => {});
  }, [zoom, dur, track]);
  useEffect(() => {
    preview.current = { ...range, loop };
    return () => { preview.current = null; };
  }, [range, loop, preview]);
  const close = () => {
    const changed = range.start !== (track.trim?.start ?? 0) ||
      range.end !== Math.min(track.trim?.end ?? dur, dur);
    if (!changed || window.confirm("저장하지 않은 구간 변경을 버릴까요?")) onClose();
  };
  const [peaks, setPeaks] = useState<number[] | undefined>(track.peaks);
  const [peaksState, setPeaksState] = useState<"ready" | "busy" | "none">(
    track.peaks ? "ready" : "none",
  );
  const wave = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  // End defaults to the full length once it is known (e.g. metadata loaded late).
  useEffect(() => {
    if (dur && !track.trim) setRange((r) => (r.end ? r : { ...r, end: dur }));
  }, [dur, track.trim]);

  useEffect(() => {
    if (track.peaks || !dur || dur > PHONE_PEAKS_MAX) return;
    let alive = true;
    setPeaksState("busy");
    phonePeaks(track)
      .then(async (p) => {
        if (!alive || !p) return;
        setPeaks(p);
        setPeaksState("ready");
        await updateMeta(track.id, { peaks: p }).catch(() => {});
        onPeaksSaved?.();
      })
      .catch(() => alive && setPeaksState("none"));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, dur]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !dur) return;
    const draw = () => {
      const r = c.getBoundingClientRect();
      const dpr = devicePixelRatio || 1;
      c.width = r.width * dpr;
      c.height = r.height * dpr;
      const g = c.getContext("2d");
      if (!g) return;
      g.scale(dpr, dpr);
      const css = getComputedStyle(c);
      const accent = css.getPropertyValue("--ink").trim();
      const soft = css.getPropertyValue("--text-2").trim();
      const w = r.width,
        h = r.height;
      const list = zoom !== null && detail ? detail : peaks?.length
        ? peaks
        : Array.from({ length: 120 }, () => 22);
      const bw = (w * dur) / (span * list.length);
      list.forEach((v, i) => {
        const t = ((i + 0.5) / list.length) * dur;
        if (t < offset - dur / list.length || t > offset + span + dur / list.length) return;
        const inside = t >= range.start && t <= range.end;
        const bh = Math.max(3, (v / 100) * (h - 14));
        g.fillStyle = inside ? accent : soft;
        g.globalAlpha = inside ? 1 : 0.35;
        g.fillRect(i * bw - offset / span * w + 0.5, (h - bh) / 2, Math.max(1, bw - 1), bh);
      });
      // hatch the parts that will be skipped
      g.globalAlpha = 0.25;
      g.strokeStyle = soft;
      g.lineWidth = 1;
      const hatch = (x0: number, x1: number) => {
        if (x1 <= x0) return;
        g.save();
        g.beginPath();
        g.rect(x0, 0, x1 - x0, h);
        g.clip();
        for (let x = x0 - h; x < x1; x += 7) {
          g.beginPath();
          g.moveTo(x, h);
          g.lineTo(x + h, 0);
          g.stroke();
        }
        g.restore();
      };
      hatch(0, Math.min(w, ((range.start - offset) / span) * w));
      hatch(Math.max(0, ((range.end - offset) / span) * w), w);
      g.globalAlpha = 1;
    };
    draw();
    addEventListener("resize", draw);
    return () => removeEventListener("resize", draw);
  }, [peaks, range, dur, zoom, detail, offset, span]);

  const adjust = (key: "start" | "end", value: number, remember = true) => {
    if (remember) setPrevious(range);
    const rounded = Math.round(value * 10) / 10;
    setRange((r) => ({
      ...r,
      [key]: key === "start"
        ? Math.max(0, Math.min(rounded, r.end - MIN_LENGTH))
        : Math.min(dur, Math.max(rounded, r.start + MIN_LENGTH)),
    }));
  };
  const [scrub, setScrub] = useState<number | null>(null);
  const head = scrub ?? (isCurrent ? position : range.start);
  const drag = (key: "start" | "end" | "head") => (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const rect = wave.current!.getBoundingClientRect();
    let target = key;
    // Overlapping touch targets still select the nearest visible line.
    if (!(e.target as HTMLElement).closest(".trim-knob")) {
      const at = offset + ((e.clientX - rect.left) / rect.width) * span;
      const distance = (t: number) => Math.abs(t - at);
      const boundary = distance(range.start) <= distance(range.end) ? "start" : "end";
      target = distance(head) < distance(range[boundary]) ? "head" : boundary;
    }
    const initial = target === "head" ? head : range[target];
    dragTime(e, rect.width, dur, initial, (v, fine) => {
      if (fine) {
        const width = Math.min(dur, 20);
        const pointer = (e.clientX - rect.left) / rect.width + (v - initial) / width;
        const anchorFraction = Math.min(0.96, Math.max(0.04, pointer));
        setZoom(Math.max(0, Math.min(dur - width, v - anchorFraction * width)));
      }
      if (target === "head") setScrub(v);
      else adjust(target, v, false);
    }, (v) => {
      setZoom(null);
      setScrub(null);
      if (v === null) return setRange(range);
      if (target !== "head") {
        if (v !== initial) setPrevious(range);
        return;
      }
      if (isCurrent) onSeek(v);
      else onPlayFrom(v);
    }, rect.left);
  };
  const headKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const t = Math.min(
      dur,
      Math.max(0, head + (e.key === "ArrowLeft" ? -5 : 5)),
    );
    if (isCurrent) onSeek(t);
    else onPlayFrom(t);
  };
  const keyMove = (key: "start" | "end") => (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    adjust(key, range[key] + (e.key === "ArrowLeft" ? -1 : 1));
  };
  const pct = (s: number) => `${Math.max(0, Math.min(1, (s - offset) / span)) * 100}%`;
  const whole = range.start <= 0.05 && range.end >= dur - 0.05;
  const labelShift = (t: number) => {
    const ratio = (t - offset) / span;
    return ratio < 0.07 ? 16 : ratio > 0.93 ? -16 : 0;
  };
  const crowded = (range.end - range.start) / span < 0.2;

  return (
    <div className="modal-backdrop trim-backdrop" onClick={close}>
      <section
        className="dialog trim-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="구간 설정"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="grabber" aria-hidden="true" />
        <div className="modal-heading">
          <h2>구간 설정</h2>
          <button
            className="icon"
            type="button"
            aria-label="닫기"
            onClick={close}
          >
            <X />
          </button>
        </div>
        <div className="trim-track">
          <Cover track={track} />
          <span>
            <b>{track.title}</b>
            <small>
              {track.artist} · 원본 {fmt(dur)}
            </small>
          </span>
        </div>

        {!dur ? (
          <p className="trim-note">
            곡 길이를 아직 몰라요. 이 곡을 한 번 재생한 뒤 다시 열어 주세요.
          </p>
        ) : (
          <>
            <div
              className="trim-wave"
              ref={wave}
              onPointerDown={(e) => {
                if (!isCurrent || !e.isPrimary) return;
                const rect = e.currentTarget.getBoundingClientRect();
                onSeek(Math.max(0, Math.min(dur, (e.clientX - rect.left) / rect.width * dur)));
              }}
            >
              <canvas ref={canvas} aria-hidden="true" />
              {/* Playhead: line through the waveform, knob above it so it never sits under a range handle. */}
              <span
                className={
                  "trim-playhead" + (scrub !== null ? " dragging" : "")
                }
                style={{ left: pct(head), visibility: head < offset || head > offset + span ? "hidden" : undefined }}
                onPointerDown={drag("head")}
              >
                <span
                  className="trim-knob"
                  role="slider"
                  tabIndex={0}
                  aria-label="재생 위치"
                  aria-valuemin={0}
                  aria-valuemax={dur}
                  aria-valuenow={head}
                  aria-valuetext={fmt(head)}
                  onKeyDown={headKey}
                />
                <span className="trim-time" style={{ marginLeft: labelShift(head) }}>{fmt(head)}</span>
              </span>
              {(["start", "end"] as const).map((key) => (
                <span
                  key={key}
                  className="trim-handle"
                  style={{ left: pct(range[key]), visibility: range[key] < offset || range[key] > offset + span ? "hidden" : undefined }}
                  role="slider"
                  tabIndex={0}
                  aria-label={key === "start" ? "시작" : "끝"}
                  aria-valuemin={0}
                  aria-valuemax={dur}
                  aria-valuenow={range[key]}
                  aria-valuetext={fmt(range[key])}
                  onPointerDown={drag(key)}
                  onKeyDown={keyMove(key)}
                >
                  <span style={{ marginLeft: labelShift(range[key]), transform: crowded
                    ? (key === "start" ? "translateY(-28px)" : undefined)
                    : undefined }}>{fmt(range[key])}</span>
                </span>
              ))}
            </div>
            <div className="trim-scale">
              <span>{fmt(offset)}</span>
              <span>{zoom === null ? "길게 눌러 확대" : "정밀 조절"}</span>
              <span>{fmt(offset + span)}</span>
            </div>
            {peaksState === "busy" && (
              <p className="trim-note">파형을 그리는 중…</p>
            )}
            {peaksState === "none" && !peaks && dur > PHONE_PEAKS_MAX && (
              <p className="trim-note">
                긴 곡이라 파형 없이 표시해요. 버튼으로 맞춰 주세요.
              </p>
            )}
            <div className="trim-sum">
              <span>
                들을 구간 <b>{fmt(range.end - range.start)}</b>
              </span>
              <span>
                지금 위치 <b>{isCurrent || scrub !== null ? fmt(head) : "—"}</b>
              </span>
            </div>

            <div className="trim-actions">
              <button type="button" className="chip-button" onClick={() => {
                if (isCurrent && playing) pause();
                else onPlayFrom(isCurrent && position >= range.start && position < range.end ? position : range.start);
              }}>{isCurrent && playing ? "일시정지" : "재생"}</button>
              <button type="button" className="chip-button" aria-pressed={loop}
                onClick={() => {
                  setLoop(!loop);
                  if (!loop) onPlayFrom(range.start);
                }}>구간 반복 {loop ? "켜짐" : "꺼짐"}</button>
              <button
                type="button"
                className="chip-button"
                onClick={() => onPlayFrom(range.start)}
              >
                <Play size={16} fill="currentColor" /> 시작부터 듣기
              </button>
              <button
                type="button"
                className="chip-button"
                onClick={() => onPlayFrom(Math.max(range.start, range.end - 5))}
              >
                <Play size={16} fill="currentColor" /> 끝 5초 전부터
              </button>
              <button
                type="button"
                className="chip-button strong"
                disabled={!isCurrent}
                onClick={() => adjust("start", position)}
              >
                여기서 시작
              </button>
              <button
                type="button"
                className="chip-button strong"
                disabled={!isCurrent}
                onClick={() => adjust("end", position)}
              >
                여기서 끝
              </button>
            </div>
            {!isCurrent && (
              <p className="trim-note">
                ‘여기서 시작·끝’은 이 곡을 들으면서 쓸 수 있어요.
              </p>
            )}

            <div className="trim-fine">
              {(["start", "end"] as const).map((key) => (
                <div key={key}>
                  <span>{key === "start" ? "시작" : "끝"}</span>
                  {[-5, -1, -0.1].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => adjust(key, range[key] + d)}
                    >
                      {d}초
                    </button>
                  ))}
                  <output>{fmt(range[key])}</output>
                  {[0.1, 1, 5].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => adjust(key, range[key] + d)}
                    >
                      +{d}초
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <p className="trim-note">
              {canFade
                ? "시작은 0.5초, 끝은 1초 동안 소리가 부드럽게 커지고 줄어요. "
                : "iPhone은 앱이 소리 크기를 바꿀 수 없어 페이드 없이 잘라요. "}
              파일은 그대로 두고 구간만 기억해요.
            </p>
          </>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setPrevious(range);
              setRange({ start: 0, end: dur });
            }}
          >
            원래대로
          </button>
          <button type="button" className="text-button" disabled={!previous}
            onClick={() => {
              if (previous) setRange(previous);
              setPrevious(undefined);
            }}>되돌리기</button>
          <button
            type="button"
            className="primary"
            disabled={!dur}
            onClick={() => onSave(whole ? undefined : range)}
          >
            저장
          </button>
        </div>
      </section>
    </div>
  );
}
