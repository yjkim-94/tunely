"use client";
import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "./icons";
import {
  PULL_THRESHOLD,
  pullDistance,
  pullIntent,
  shouldRefresh,
} from "./lib/pull.ts";

/** Longest the refreshing state stays up if something hangs (DESIGN.md 10.1). */
const REFRESH_CAP_MS = 10000;
/** Starting a touch on these never pulls: seek/trim bars, reorder grips, sliders and text fields. */
const NO_PULL =
  ".seek, .trim-track, .grip, input, textarea, select, [role='slider']";

const atTop = () => (document.scrollingElement?.scrollTop ?? 0) <= 0;

/**
 * Pull-to-refresh for the page scroll (the installed iPhone app has no native one).
 * Owns its own state so a pull never re-renders the whole app. `onRefresh` must not throw.
 */
export function PullToRefresh({
  onRefresh,
}: {
  onRefresh: () => Promise<void>;
}) {
  const [dist, setDist] = useState(0);
  const [phase, setPhase] = useState<"idle" | "pulling" | "refreshing">("idle");
  const refreshRef = useRef(onRefresh);
  useEffect(() => {
    refreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    let active = false;
    let intent: ReturnType<typeof pullIntent> = "undecided";
    let x0 = 0;
    let y0 = 0;
    let d = 0;
    let busy = false;
    let alive = true;

    const stop = () => {
      active = false;
      d = 0;
      if (!busy) {
        setPhase("idle");
        setDist(0);
      }
    };
    const onStart = (e: TouchEvent) => {
      active = false;
      if (busy || e.touches.length !== 1 || !atTop()) return;
      // Any open sheet, dialog or the full player blocks it.
      if (document.querySelector("[role='dialog']")) return;
      if ((e.target as Element | null)?.closest?.(NO_PULL)) return;
      active = true;
      intent = "undecided";
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      d = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length !== 1 || (intent !== "pull" && !atTop())) {
        stop();
        return;
      }
      const dx = e.touches[0].clientX - x0;
      const dy = e.touches[0].clientY - y0;
      if (intent === "undecided") {
        intent = pullIntent(dx, dy);
        if (intent === "ignore") {
          active = false;
          return;
        }
        if (intent === "undecided") return;
      }
      if (dy <= 0) {
        stop();
        return;
      }
      // iOS only honours this on a non-passive listener; it stops the page rubber-banding.
      if (e.cancelable) e.preventDefault();
      d = pullDistance(dy);
      setPhase("pulling");
      setDist(d);
    };
    const onEnd = () => {
      if (!active || intent !== "pull") {
        active = false;
        return;
      }
      const go = shouldRefresh(d);
      active = false;
      if (!go) return stop();
      busy = true;
      setPhase("refreshing");
      setDist(PULL_THRESHOLD);
      const cap = new Promise<void>((r) => setTimeout(r, REFRESH_CAP_MS));
      void Promise.race([refreshRef.current().catch(() => {}), cap]).then(
        () => {
          busy = false;
          if (alive) stop();
        },
      );
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd, { passive: true });
    document.addEventListener("touchcancel", stop, { passive: true });
    return () => {
      alive = false;
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", stop);
    };
  }, []);

  const refreshing = phase === "refreshing";
  const progress = Math.min(dist / PULL_THRESHOLD, 1);
  return (
    <div
      className={"pull-indicator" + (phase === "pulling" ? " dragging" : "")}
      style={
        {
          "--pull": `${dist}px`,
          opacity: dist > 0 ? progress : 0,
        } as React.CSSProperties
      }
      role="status"
    >
      {refreshing && <span className="sr-only">새로 고치는 중이에요</span>}
      <RefreshCw
        size={20}
        className={refreshing ? "spin" : undefined}
        style={
          refreshing ? undefined : { transform: `rotate(${progress * 180}deg)` }
        }
      />
    </div>
  );
}
