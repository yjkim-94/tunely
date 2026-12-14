"use client";
import { useEffect, useState } from "react";
import { getMeta, type Track } from "./db";
import { Music2 } from "./icons";

/**
 * Object URLs of cover art, shared per Blob object and reference-counted: a URL is created
 * by the first <Cover> that shows the Blob and revoked when the last one lets go, so no
 * URL is revoked while a picture still uses it and unmounted (deleted) songs release theirs.
 */
const urls = new WeakMap<Blob, { url: string; refs: number }>();
function acquire(b: Blob) {
  let e = urls.get(b);
  if (!e) {
    e = { url: URL.createObjectURL(b), refs: 0 };
    urls.set(b, e);
  }
  e.refs++;
  return e.url;
}
function release(b: Blob) {
  const e = urls.get(b);
  if (e && --e.refs <= 0) {
    URL.revokeObjectURL(e.url);
    urls.delete(b);
  }
}

export function Cover({
  track,
  large = false,
}: {
  track?: Pick<Track, "id" | "art" | "thumbnail">;
  large?: boolean;
}) {
  const art = track?.art;
  const id = track?.id;
  // iOS rewrites a record's Blobs on any write and kills URLs made from the old one. When the
  // picture fails to load, read the record again once: `fresh.blob` null = that failed too.
  const [fresh, setFresh] = useState<{ for: Blob; blob: Blob | null }>();
  const eff = fresh && fresh.for === art ? fresh.blob : art;
  const [url, setUrl] = useState<string>();
  const [badThumb, setBadThumb] = useState<string>();
  useEffect(() => {
    if (!eff) {
      setUrl(undefined);
      return;
    }
    setUrl(acquire(eff));
    return () => release(eff);
  }, [eff]);
  const thumb =
    !eff && track?.thumbnail !== badThumb ? track?.thumbnail : undefined;
  const src = eff ? url : thumb;
  const onError = (e: React.SyntheticEvent<HTMLImageElement>) => {
    // An error from a URL already revoked (Cover switched Blobs) must not use up the retry.
    if (eff && e.currentTarget.getAttribute("src") !== urls.get(eff)?.url)
      return;
    if (!eff) return setBadThumb(track?.thumbnail);
    if (!art || !id || (fresh && fresh.for === art))
      return setFresh({ for: art as Blob, blob: null });
    void getMeta(id)
      .then((m) => setFresh({ for: art, blob: m?.art ?? null }))
      .catch(() => setFresh({ for: art, blob: null }));
  };
  return (
    <div className={"cover " + (large ? "large" : "")}>
      {src ? (
        <img
          src={src}
          alt=""
          loading={large ? undefined : "lazy"}
          decoding="async"
          onError={onError}
        />
      ) : (
        <Music2 size={large ? 68 : 24} />
      )}
    </div>
  );
}
