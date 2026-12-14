"use client";
/** Client store for the 꾸미기 settings; constants live in look-config.ts. */
import { useSyncExternalStore } from "react";
import {
  DEFAULT_LOOK,
  LOOK_KEY,
  THEMES,
  THEME_COLOR,
  validLook,
  type Look,
} from "./look-config";
export { DEFAULT_LOOK, THEMES, type Look };

let current: Look = DEFAULT_LOOK;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  try {
    current = validLook(JSON.parse(localStorage.getItem(LOOK_KEY) || "{}"));
  } catch {}
}

export function applyLook(l: Look) {
  document.documentElement.dataset.theme = l.theme;
  // Status bar matches the background of the active theme.
  const night =
    l.theme === "night" ||
    (l.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", night ? THEME_COLOR.dark : THEME_COLOR.light);
}

/** Current settings outside React (the hook returns defaults during hydration). */
export function getLook(): Look {
  return current;
}

export function setLook(patch: Partial<Look>) {
  current = validLook({ ...current, ...patch });
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(current));
  } catch {}
  applyLook(current);
  listeners.forEach((fn) => fn());
}

export function useLook(): Look {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    () => current,
    () => DEFAULT_LOOK,
  );
}
