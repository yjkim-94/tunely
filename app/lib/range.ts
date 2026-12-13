/** Seconds actually played: the trimmed range when set. */
export const trackRange = (
  t: { duration: number; trim?: { start: number; end: number } } | undefined,
  fullDuration?: number,
) => {
  const full = fullDuration || t?.duration || 0;
  const start = t?.trim ? Math.max(0, t.trim.start) : 0;
  const end = t?.trim ? Math.min(t.trim.end, full || t.trim.end) : full;
  return { start, end, length: Math.max(0, end - start), trimmed: !!t?.trim };
};

export type RangeStep = {
  /** New value of the "already advanced" latch. */
  advanced: boolean;
  /**
   * free: no range applies (set volume to `volume`); seek: jump to `seekTo`;
   * end: the end point was reached, move on; end-again: already moved on, do nothing;
   * inside: playing inside the range (set volume to `volume`).
   */
  action: "free" | "seek" | "end" | "end-again" | "inside";
  seekTo?: number;
  volume?: number;
};
/**
 * Decision of one range check at playback time `t`. `gain` is the sleep-timer fade factor;
 * `canFade` tells whether the platform lets us change the volume (not iOS).
 */
export function rangeStep(p: {
  t: number;
  start: number;
  end: number;
  on: boolean;
  advanced: boolean;
  canFade: boolean;
  gain: number;
}): RangeStep {
  const { t, start, end, on, canFade, gain } = p;
  let advanced = p.advanced;
  if (!on || end <= start) return { advanced, action: "free", volume: gain };
  if (t < end - 1) advanced = false; // e.g. repeat-one jumped back
  if (t < start - 0.25) return { advanced, action: "seek", seekTo: start };
  if (t >= end - 0.05) {
    if (advanced) return { advanced, action: "end-again" };
    return { advanced: true, action: "end", volume: 1 };
  }
  if (canFade) {
    const fadeIn = start > 0 ? (t - start) / 0.5 : 1;
    const fadeOut = (end - t) / 1;
    return {
      advanced,
      action: "inside",
      volume: Math.max(0, Math.min(1, fadeIn, fadeOut)) * gain,
    };
  }
  return { advanced, action: "inside", volume: gain };
}
