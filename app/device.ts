/** This install's device id and name (browser only; call at request time, never at module load). */
import { isDeviceId, newDeviceId } from "./lib/device";

const ID_KEY = "tunely-device-id";
const NAME_KEY = "tunely-device-name";

// Fallback when localStorage is unavailable: stays the same for the session.
let memoryId: string | undefined;

function create(): string {
  return newDeviceId((n) => crypto.getRandomValues(new Uint8Array(n)));
}

export function deviceId(): string {
  try {
    const s = localStorage.getItem(ID_KEY);
    if (isDeviceId(s)) return s;
    const id = (memoryId ??= create());
    localStorage.setItem(ID_KEY, id);
    return id;
  } catch {
    return (memoryId ??= create());
  }
}

export function setDeviceId(id: string): void {
  memoryId = id;
  try {
    localStorage.setItem(ID_KEY, id);
  } catch {}
}

export function deviceName(): string | null {
  try {
    return localStorage.getItem(NAME_KEY);
  } catch {
    return null;
  }
}

export function setDeviceName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {}
}

const ASKED_KEY = "tunely-device-name-asked";

/** Whether the name sheet was already shown and dismissed with "나중에". */
export function nameAsked(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setNameAsked(): void {
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {}
}
