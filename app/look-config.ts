/**
 * "꾸미기" settings (server-safe part): theme only (DESIGN.md).
 * Stored per device in localStorage and applied as data-theme on <html>.
 * layout.tsx runs the same logic inline before first paint to avoid a flash.
 * Old saved values (accent, font, icons) are ignored.
 */

export type Look = {
  theme: "auto" | "day" | "night";
};
export const DEFAULT_LOOK: Look = { theme: "auto" };
export const LOOK_KEY = "tunely-look";

export const THEMES: [Look["theme"], string][] = [
  ["auto", "자동"],
  ["day", "밝게"],
  ["night", "어둡게"],
];

export const THEME_COLOR = { light: "#f4f4f2", dark: "#0f0f10" };

/** Keeps only known fields; anything else (including old accent/font/icons) is dropped. */
export function validLook(raw: unknown): Look {
  const t =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>).theme : undefined;
  return {
    theme: THEMES.some((x) => x[0] === t) ? (t as Look["theme"]) : DEFAULT_LOOK.theme,
  };
}

/** Inline script for <head>: same as applyLook, before React loads. */
export const EARLY_LOOK_SCRIPT = `(function(){try{
var l={};try{l=JSON.parse(localStorage.getItem(${JSON.stringify(LOOK_KEY)})||"{}")||{}}catch(e){}
var t=${JSON.stringify(THEMES.map((x) => x[0]))}.indexOf(l.theme)>=0?l.theme:${JSON.stringify(DEFAULT_LOOK.theme)};
var r=document.documentElement;r.dataset.theme=t;
var n=t==="night"||(t==="auto"&&matchMedia("(prefers-color-scheme: dark)").matches);
var m=document.querySelector('meta[name="theme-color"]');
if(m)m.setAttribute("content",n?${JSON.stringify(THEME_COLOR.dark)}:${JSON.stringify(THEME_COLOR.light)});
}catch(e){}})();`;
