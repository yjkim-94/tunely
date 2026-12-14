/** Pure helpers for the per-install device id (see app/device.ts for storage). */

const ID = /^[A-Za-z0-9_-]{22}$/;
const WEEK = 7 * 86400 * 1000;

export function isDeviceId(s: unknown): s is string {
  return typeof s === "string" && ID.test(s);
}

/** 16 random bytes as 22 base64url characters (no padding). */
export function newDeviceId(rand: (n: number) => Uint8Array): string {
  const b = rand(16);
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function defaultDeviceName(
  ua: string,
  maxTouchPoints: number,
): "iPad" | "iPhone" {
  if (ua.includes("iPad")) return "iPad";
  if (ua.includes("Macintosh") && maxTouchPoints > 1) return "iPad";
  return "iPhone";
}

export function recentlyActive(lastSeen: string | null, now: number): boolean {
  if (!lastSeen) return false;
  const t = Date.parse(lastSeen);
  return Number.isFinite(t) && now - t <= WEEK;
}

/** Adopt only a real other device, and only while this install has no songs or playlists. */
export function shouldAdopt(
  target: string,
  current: string,
  localItems: number,
): boolean {
  return target !== "legacy" && target !== current && localItems === 0;
}

/** localStorage key marking that the first full backup for this device was queued. */
export function initKey(deviceId: string): string {
  return "tunely-sync-init-v2:" + deviceId;
}
