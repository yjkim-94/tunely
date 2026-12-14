// Cover colour extraction. Pure (no DOM) so it runs under `node --test`.
// This file computes colours, so it is exempt from the "no colour literals" rule.
const BG_CONTRAST = 6;
const INK2_CONTRAST = 5.4;

export type Tint = { bg: string; ink: string; ink2: string; accent: string };

export const DEFAULT_TINT: Tint = {
  bg: "#2f3136",
  ink: "#ffffff",
  ink2: "#d6d6d6",
  accent: "#ffffff",
};

type RGB = [number, number, number];
type HSL = [number, number, number]; // h 0-360, s 0-1, l 0-1

const toHex = ([r, g, b]: RGB) =>
  "#" +
  [r, g, b]
    .map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0"))
    .join("");
const fromHex = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;

function rgbToHsl([r, g, b]: RGB): HSL {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

function hslToRgb([h, s, l]: HSL): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

const luminance = (hex: string) => {
  const [r, g, b] = fromHex(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two `#rrggbb` colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const hueGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

type Bucket = { n: number; sum: RGB; score: number; avg: RGB; hsl: HSL };

/** Pick a contrast-safe tint from RGBA pixels; null when no usable colour. */
export function pickTint(rgba: ArrayLike<number>): Tint | null {
  const map = new Map<number, { n: number; sum: RGB }>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const px: RGB = [rgba[i], rgba[i + 1], rgba[i + 2]];
    const [, s, l] = rgbToHsl(px);
    if (l > 0.92 || l < 0.06 || s < 0.15) continue;
    const key = ((px[0] >> 4) << 8) | ((px[1] >> 4) << 4) | (px[2] >> 4);
    const b = map.get(key) ?? { n: 0, sum: [0, 0, 0] as RGB };
    b.n++;
    b.sum[0] += px[0];
    b.sum[1] += px[1];
    b.sum[2] += px[2];
    map.set(key, b);
  }
  const buckets: Bucket[] = [...map.values()]
    .map((b) => {
      const avg = b.sum.map((v) => v / b.n) as RGB;
      const hsl = rgbToHsl(avg);
      return { ...b, avg, hsl, score: b.n * (0.5 + hsl[1]) };
    })
    .sort((a, b) => b.score - a.score);
  const top = buckets[0];
  if (!top) return null;

  const [h, s, l0] = top.hsl;
  // Text sits on translucent glass over this colour, so keep a margin over the 4.5:1
  // minimum (DESIGN.md 3.3): 6:1 for --cover-ink, 5.4:1 for --cover-ink-2.
  let l = Math.min(l0, 0.45);
  let bg = toHex(hslToRgb([h, s, l]));
  while (contrast(bg, "#ffffff") < BG_CONTRAST && l > 0) {
    l = Math.max(0, l - 0.02);
    bg = toHex(hslToRgb([h, s, l]));
  }

  const ink = "#ffffff";
  let w = 0.82;
  const bgRgb = fromHex(bg);
  const mixWhite = (k: number) => toHex(bgRgb.map((v) => v + (255 - v) * k) as RGB);
  let ink2 = mixWhite(w);
  while (contrast(bg, ink2) < INK2_CONTRAST && w < 1) {
    w = Math.min(1, w + 0.02);
    ink2 = mixWhite(w);
  }

  let accent = "#ffffff";
  const other = buckets.find((b) => hueGap(b.hsl[0], h) > 30);
  if (other) {
    let [oh, os, ol] = other.hsl;
    let c = toHex(hslToRgb([oh, os, ol]));
    while (contrast(bg, c) < 3 && ol < 1) {
      ol = Math.min(1, ol + 0.04);
      c = toHex(hslToRgb([oh, os, ol]));
    }
    if (contrast(bg, c) >= 3) accent = c;
  }
  return { bg, ink, ink2, accent };
}
