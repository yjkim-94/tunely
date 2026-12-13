"use client";
import { useState } from "react";
import type { Track } from "./db";
import { Music2 } from "./icons";
import { Lru } from "./lib/lru.ts";

/**
 * Object URLs of cover art, one per song id (LRU of 300). A list refresh reads the same
 * images again as new Blob objects; the URL is reused while the image is the same
 * (size and type), so rows do not reload their pictures. Evicted URLs are revoked.
 */
type Entry = { url: string; size: number; type: string };
const urls = new Lru<string, Entry>(300, (_, e) => URL.revokeObjectURL(e.url));

export function coverUrl(id: string, art: Blob): string {
  const e = urls.get(id);
  if (e && e.size === art.size && e.type === art.type) return e.url;
  const url = URL.createObjectURL(art);
  urls.set(id, { url, size: art.size, type: art.type });
  return url;
}

/** Drop the cached URL of a song whose art was replaced. */
export const forgetCover = (id: string) => urls.delete(id);

export function Cover({
  track,
  large = false,
}: {
  track?: Pick<Track, "id" | "art" | "thumbnail">;
  large?: boolean;
}) {
  const [bad, setBad] = useState<string>();
  const url = track?.art ? coverUrl(track.id, track.art) : track?.thumbnail;
  const src = url && url !== bad ? url : undefined;
  return (
    <div className={"cover " + (large ? "large" : "")}>
      {src ? (
        <img
          src={src}
          alt=""
          loading={large ? undefined : "lazy"}
          decoding="async"
          onError={() => setBad(url)}
        />
      ) : (
        <Music2 size={large ? 68 : 24} />
      )}
    </div>
  );
}
