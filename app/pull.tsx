"use client";
import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "./icons";
import {
  PULL_THRESHOLD,
  pullDistance,
  pullIntent,
  pullRotation,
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
    let running = false; // onRefresh still unsettled, even after the cap ended the visible refresh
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
      if (busy || running || e.touches.length !== 1 || !atTop()) return;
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
      running = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cap = new Promise<void>((r) => {
        timer = setTimeout(r, REFRESH_CAP_MS);
      });
      const job = refreshRef
        .current()
        .catch(() => {})
        .then(() => {
          running = false;
        });
      void Promise.race([job, cap]).then(() => {
        clearTimeout(timer);
        busy = false;
        if (alive) stop();
      });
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

  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const refreshing = phase === "refreshing";
  const progress = Math.min(dist / PULL_THRESHOLD, 1);
  return (
    <>
      <span role="status" className="sr-only">
        {refreshing ? "새로 고치는 중이에요" : ""}
      </span>
      <div
        className={
          "pull-indicator" +
          (phase === "pulling" ? " dragging" : "") +
          (refreshing ? " refreshing" : "")
        }
        style={
          {
            "--pull": `${dist}px`,
            opacity: dist > 0 ? progress : 0,
          } as React.CSSProperties
        }
        aria-hidden="true"
      >
        <RefreshCw
          size={20}
          className={refreshing ? "spin" : undefined}
          style={
            refreshing || reduced
              ? undefined
              : { transform: `rotate(${pullRotation(dist, reduced)}deg)` }
          }
        />
      </div>
    </>
  );
}
