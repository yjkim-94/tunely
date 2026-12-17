"use client";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

/**
 * Drag-to-reorder for a vertical list (DESIGN.md 8.2). The row's grip button is dragged with
 * pointer events; the grip also takes ArrowUp/ArrowDown for a one-step move (keyboard and
 * screen readers). `scope` tells lists apart; `ids` is the current order of the rows shown.
 */
type Drag = { id: string; from: number; to: number; dy: number };
type Start = {
  id: string;
  from: number;
  to: number;
  key: string;
  y: number;
  finger: number;
  scroll: number;
  mids: number[];
  h: number;
};

const move = <T,>(arr: T[], from: number, to: number) => {
  const a = [...arr];
  const [x] = a.splice(from, 1);
  a.splice(to, 0, x);
  return a;
};

export function useReorder(
  scope: string,
  ids: string[],
  onChange: (next: string[]) => void,
) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const start = useRef<Start | null>(null);

  const scrollFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), []);
  const place = (s: Start, dy: number) => {
      const center = s.mids[s.from] + dy;
      let to = s.from;
      s.mids.forEach((m, j) => {
        if (j > s.from && center > m) to = Math.max(to, j);
        if (j < s.from && center < m) to = Math.min(to, j);
      });
      s.to = to;
      setDrag({ id: s.id, from: s.from, to, dy });

  };
  const focusGrip = (id: string) =>
    requestAnimationFrame(() => {
      for (const el of document.querySelectorAll<HTMLElement>(
        "[data-grip-scope]",
      ))
        if (el.dataset.gripScope === scope && el.dataset.gripId === id)
          return el.focus();
    });

  const finish = (commit: boolean) => {
    cancelAnimationFrame(scrollFrame.current);
    const s = start.current;
    start.current = null;
    setDrag(null);
    // `to` lives in the ref: the drag state seen by this closure can be one move behind.
    if (commit && s && s.to !== s.from) onChange(move(ids, s.from, s.to));
  };
  // The list changed under the finger (song added/removed/reordered): drop the drag.
  const key = ids.join("|");
  useEffect(() => {
    if (start.current && start.current.key !== key) {
      start.current = null;
      setDrag(null);
    }
  }, [key]);

  /** Spread onto the row element. */
  const rowProps = (id: string, className: string) => {
    let style: CSSProperties | undefined;
    const dragging = drag?.id === id;
    if (drag) {
      const i = ids.indexOf(id);
      const h = start.current?.h ?? 0;
      if (dragging) style = { transform: `translateY(${drag.dy}px)` };
      else if (drag.from < drag.to && i > drag.from && i <= drag.to)
        style = { transform: `translateY(${-h}px)` };
      else if (drag.to < drag.from && i >= drag.to && i < drag.from)
        style = { transform: `translateY(${h}px)` };
    }
    return {
      "data-reorder-scope": scope,
      "data-reorder-id": id,
      className: `${className} reorder-row${dragging ? " is-dragging" : ""}`,
      style,
    };
  };

  /** Spread onto the grip <button>; the caller adds the aria-label and the icon. */
  const gripProps = (id: string) => ({
    type: "button" as const,
    className: "icon subtle grip",
    "data-grip-scope": scope,
    "data-grip-id": id,
    "aria-keyshortcuts": "ArrowUp ArrowDown",
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button > 0) return;
      const rows = [
        ...document.querySelectorAll<HTMLElement>("[data-reorder-scope]"),
      ].filter((r) => r.dataset.reorderScope === scope);
      const from = ids.indexOf(id);
      if (
        from < 0 ||
        rows.length !== ids.length ||
        rows.some((r, i) => r.dataset.reorderId !== ids[i])
      )
        return;
      const rects = rows.map((r) => r.getBoundingClientRect());
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      start.current = {
        id,
        from,
        to: from,
        key,
        y: e.clientY,
        finger: e.clientY,
        scroll: 0,
        mids: rects.map((r) => r.top + r.height / 2),
        h: rects[from].height,
      };
      setDrag({ id, from, to: from, dy: 0 });
      const panel = e.currentTarget.closest<HTMLElement>(".full-player") ?? document.scrollingElement;
      const state = start.current;
      if (!panel) return;
      const initial = panel.scrollTop;
      const scroll = () => {
        if (start.current !== state) return;
        const bounds = panel === document.scrollingElement
          ? { top: 0, bottom: window.innerHeight }
          : panel.getBoundingClientRect();
        const y = state.finger;
        if (y < bounds.top + 60) panel.scrollTop -= 6;
        else if (y > bounds.bottom - (scope === "list" ? 180 : 60)) panel.scrollTop += 6;
        const delta = panel.scrollTop - initial;
        if (state.scroll !== delta) {
          state.scroll = delta;
          place(state, y - state.y + delta);
        }
        scrollFrame.current = requestAnimationFrame(scroll);
      };
      scrollFrame.current = requestAnimationFrame(scroll);
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const s = start.current;
      if (!s) return;
      s.finger = e.clientY;
      place(s, e.clientY - s.y + s.scroll);
    },
    onPointerUp: () => finish(true),
    onPointerCancel: () => finish(false),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const i = ids.indexOf(id);
      const j = i + (e.key === "ArrowUp" ? -1 : 1);
      if (i < 0 || j < 0 || j >= ids.length) return;
      onChange(move(ids, i, j));
      focusGrip(id);
    },
  });

  return { rowProps, gripProps };
}
