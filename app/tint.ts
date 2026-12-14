"use client";
import { useEffect, useState, type CSSProperties } from "react";
import { db, type Meta } from "./db";
import { DEFAULT_TINT, pickTint, type Tint } from "./lib/tint.ts";

export { DEFAULT_TINT };

const SIZE = 32;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = src;
  });
}

/**
 * Sample a cover into a tint. `null` = read fine but no usable colour (worth persisting);
 * `undefined` = the read itself failed (tainted canvas, broken image, no canvas): may be temporary.
 */
export async function sampleTint(src: Blob | string): Promise<Tint | null | undefined> {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return undefined;
    if (typeof src === "string") {
      ctx.drawImage(await loadImage(src), 0, 0, SIZE, SIZE);
    } else {
      const bmp = await createImageBitmap(src);
      try {
        ctx.drawImage(bmp, 0, 0, SIZE, SIZE);
      } finally {
        bmp.close();
      }
    }
    return pickTint(ctx.getImageData(0, 0, SIZE, SIZE).data);
  } catch {
    return undefined;
  }
}

/** One sampling attempt per song per session, so a failing cover never retries on re-render. */
const attempts = new Map<string, Promise<Tint | null | undefined>>();

function sampleOnce(track: Pick<Meta, "id" | "art" | "thumbnail">) {
  let p = attempts.get(track.id);
  if (!p) {
    const src = track.art ?? track.thumbnail;
    p = src ? sampleTint(src) : Promise.resolve(undefined);
    attempts.set(track.id, p);
  }
  return p;
}

/** The song's cover colour: stored value, else sampled once and saved to `meta` (never `tracks`). */
export function useTint(track?: Pick<Meta, "id" | "art" | "thumbnail" | "tint">): Tint {
  const [sampled, setSampled] = useState<{ id: string; tint: Tint | null }>();
  const id = track?.id;
  const known = track?.tint !== undefined;
  const art = track?.art;
  const thumbnail = track?.thumbnail;
  useEffect(() => {
    if (!id || known) return;
    let live = true;
    sampleOnce({ id, art, thumbnail }).then((tint) => {
      if (!live) return;
      setSampled({ id, tint: tint ?? null });
      // Persist "no usable colour" (null) for any source; a failed read (undefined) may be
      // temporary and stays in the session cache only.
      if (tint !== undefined) db.meta.update(id, { tint }).catch(() => {});
    });
    return () => {
      live = false;
    };
  }, [id, known, art, thumbnail]);
  if (!track) return DEFAULT_TINT;
  if (track.tint !== undefined) return track.tint ?? DEFAULT_TINT;
  return (sampled?.id === track.id ? sampled.tint : null) ?? DEFAULT_TINT;
}

export const tintStyle = (t: Tint): CSSProperties =>
  ({
    "--cover": t.bg,
    "--cover-ink": t.ink,
    "--cover-ink-2": t.ink2,
    "--cover-accent": t.accent,
  }) as CSSProperties;
