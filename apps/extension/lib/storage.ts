/**
 * One pairing with a portal server. Several can be kept (e.g. 本地 + 线上) and one is active: the extension only polls
 * the active one, and switching never needs a new pairing code.
 */
export type Profile = {
  id: string;
  /** Shown in the popup / options, e.g. "本地" or "线上". */
  label: string;
  serverUrl: string;
  token: string;
  deviceId: string;
  deviceName: string;
};

/** What is stored (local is fine; syncing across the user's Chrome profile is unnecessary). */
type StoredSettings = {
  profiles: Profile[];
  activeId: string | null;
  /** User-side pause (independent from the server-side device status). */
  paused: boolean;
};

/** Stored settings plus the active pairing's fields, flattened (null / defaults when nothing is paired). */
export type Settings = StoredSettings & {
  serverUrl: string;
  token: string | null;
  deviceId: string | null;
  deviceName: string;
};

/** Where API calls go: captured once per polling session so a switch mid-job cannot misroute its result. */
export type Conn = { serverUrl: string; token: string | null };

export type RunnerState = {
  phase: "unpaired" | "idle" | "polling" | "running" | "paused" | "error";
  serverStatus: "active" | "paused" | "revoked" | null;
  currentJob: { id: string; url: string; startedAt: number } | null;
  lastError: string | null;
  lastPollAt: number | null;
  stats: { done: number; failed: number; authRequired: number };
  workTabId: number | null;
};

const DEFAULT_STORED: StoredSettings = { profiles: [], activeId: null, paused: false };
export const DEFAULT_STATE: RunnerState = {
  phase: "unpaired",
  serverStatus: null,
  currentJob: null,
  lastError: null,
  lastPollAt: null,
  stats: { done: 0, failed: 0, authRequired: 0 },
  workTabId: null,
};

export const isLocalUrl = (url: string) => {
  try {
    const h = new URL(url).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h.endsWith(".localhost") || h.endsWith(".test");
  } catch {
    return false;
  }
};
export const defaultLabel = (url: string) => (isLocalUrl(url) ? "本地" : "线上");
const normUrl = (url: string) => url.trim().replace(/\/+$/, "");

/** Settings written by extension ≤ 0.4.x: a single pairing at the top level. */
type LegacySettings = { serverUrl?: string; token?: string | null; deviceId?: string | null; deviceName?: string; paused?: boolean };

async function readStored(): Promise<StoredSettings> {
  const { settings } = await browser.storage.local.get("settings");
  const raw = (settings ?? {}) as Partial<StoredSettings> & LegacySettings;
  if (Array.isArray(raw.profiles)) return { ...DEFAULT_STORED, ...raw, profiles: raw.profiles };
  // Upgrade an old single pairing into the first profile, keeping its token (no re-pairing needed).
  const stored: StoredSettings = { ...DEFAULT_STORED, paused: Boolean(raw.paused) };
  if (raw.token && raw.serverUrl) {
    const p: Profile = {
      id: crypto.randomUUID(),
      label: defaultLabel(raw.serverUrl),
      serverUrl: normUrl(raw.serverUrl),
      token: raw.token,
      deviceId: raw.deviceId ?? "",
      deviceName: raw.deviceName ?? "",
    };
    stored.profiles = [p];
    stored.activeId = p.id;
  }
  await browser.storage.local.set({ settings: stored });
  return stored;
}

const writeStored = (s: StoredSettings) => browser.storage.local.set({ settings: s });

export async function getSettings(): Promise<Settings> {
  const s = await readStored();
  const a = s.profiles.find((p) => p.id === s.activeId) ?? null;
  return { ...s, serverUrl: a?.serverUrl ?? "", token: a?.token ?? null, deviceId: a?.deviceId ?? null, deviceName: a?.deviceName ?? "" };
}

export async function setPaused(paused: boolean) {
  await writeStored({ ...(await readStored()), paused });
}

/** Add a pairing (or replace the one for the same server URL) and make it active. */
export async function savePairing(p: Omit<Profile, "id">): Promise<Profile> {
  const s = await readStored();
  const url = normUrl(p.serverUrl);
  const prev = s.profiles.find((x) => x.serverUrl === url);
  const profile: Profile = { ...p, serverUrl: url, id: prev?.id ?? crypto.randomUUID() };
  const profiles = prev ? s.profiles.map((x) => (x.id === prev.id ? profile : x)) : [...s.profiles, profile];
  await writeStored({ ...s, profiles, activeId: profile.id, paused: false });
  return profile;
}

/** Make another saved pairing active. Returns false when it does not exist. */
export async function switchProfile(id: string): Promise<boolean> {
  const s = await readStored();
  if (!s.profiles.some((p) => p.id === id)) return false;
  if (s.activeId !== id) await writeStored({ ...s, activeId: id });
  return true;
}

export async function renameProfile(id: string, label: string) {
  const s = await readStored();
  await writeStored({ ...s, profiles: s.profiles.map((p) => (p.id === id ? { ...p, label: label.trim() || p.label } : p)) });
}

/** Forget a pairing; if it was active, the first remaining one (if any) becomes active. */
export async function removeProfile(id: string) {
  const s = await readStored();
  const profiles = s.profiles.filter((p) => p.id !== id);
  await writeStored({ ...s, profiles, activeId: s.activeId === id ? (profiles[0]?.id ?? null) : s.activeId });
}

export async function getState(): Promise<RunnerState> {
  const { state } = await browser.storage.local.get("state");
  return { ...DEFAULT_STATE, ...(state as Partial<RunnerState> | undefined) };
}
export async function setState(patch: Partial<RunnerState>) {
  const cur = await getState();
  await browser.storage.local.set({ state: { ...cur, ...patch } });
}
