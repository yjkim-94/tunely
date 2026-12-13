"use client";
import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

/**
 * Drag-to-reorder for a vertical list (DESIGN.md 8.4). The row's grip button is dragged with
 * pointer events; the grip also takes ArrowUp/ArrowDown for a one-step move (keyboard and
 * screen readers). `scope` tells lists apart; `ids` is the current order of the rows shown.
 */
type Drag = { id: string; from: number; to: number; dy: number };
type Start = { id: string; from: number; y: number; mids: number[]; h: number };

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

  const focusGrip = (id: string) =>
    requestAnimationFrame(() => {
      for (const el of document.querySelectorAll<HTMLElement>(
        "[data-grip-scope]",
      ))
        if (el.dataset.gripScope === scope && el.dataset.gripId === id)
          return el.focus();
    });

  const finish = (commit: boolean) => {
    const s = start.current;
    const d = drag;
    start.current = null;
    setDrag(null);
    if (commit && s && d && d.to !== d.from) onChange(move(ids, d.from, d.to));
  };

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
        y: e.clientY,
        mids: rects.map((r) => r.top + r.height / 2),
        h: rects[from].height,
      };
      setDrag({ id, from, to: from, dy: 0 });
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const s = start.current;
      if (!s) return;
      const dy = e.clientY - s.y;
      const center = s.mids[s.from] + dy;
      let to = s.from;
      s.mids.forEach((m, j) => {
        if (j > s.from && center > m) to = Math.max(to, j);
        if (j < s.from && center < m) to = Math.min(to, j);
      });
      setDrag({ id: s.id, from: s.from, to, dy });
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
