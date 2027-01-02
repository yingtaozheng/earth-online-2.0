// How often this device used the player's own API key, for the per-tier own-key limits (data/tiers.ts). Only
// successful requests are counted, like Earth Online AI. Kept on this device only (never synced or backed up), and
// only timestamps: nothing about what was asked.

import { OWN_KEY_WINDOW_DAYS, type OwnKeyKind } from '../data/tiers';

export const OWN_KEY_USAGE_KEY = 'earth-online/own-key-usage';
const WINDOW_MS = OWN_KEY_WINDOW_DAYS * 86_400_000;

export type OwnKeyLog = Record<OwnKeyKind, number[]>;

export interface OwnKeyStatus {
  used: number;
  limit: number;
  left: number;
  /** When the oldest counted request drops out of the window, if the limit is reached. */
  nextFree: Date | null;
}

const empty = (): OwnKeyLog => ({ checkin: [], quests: [] });

/** Drops requests older than the window and anything malformed. */
export function pruneLog(log: unknown, now: number): OwnKeyLog {
  const src = (log && typeof log === 'object' ? log : {}) as Record<string, unknown>;
  const clean = (v: unknown) =>
    (Array.isArray(v) ? v : []).filter((t): t is number => typeof t === 'number' && t > now - WINDOW_MS && t <= now + 60_000).sort((a, b) => a - b);
  return { checkin: clean(src.checkin), quests: clean(src.quests) };
}

/** Where the player stands against a limit. */
export function ownKeyStatus(log: OwnKeyLog, kind: OwnKeyKind, limit: number, now: number): OwnKeyStatus {
  const times = pruneLog(log, now)[kind];
  const used = times.length;
  const left = Math.max(0, limit - used);
  const nextFree = left === 0 && used > 0 ? new Date(times[used - limit] + WINDOW_MS) : null;
  return { used, limit, left, nextFree };
}

export function readOwnKeyLog(now = Date.now()): OwnKeyLog {
  try {
    return pruneLog(JSON.parse(localStorage.getItem(OWN_KEY_USAGE_KEY) ?? 'null'), now);
  } catch {
    return empty();
  }
}

const listeners = new Set<() => void>();
export function subscribeOwnKeyLog(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === OWN_KEY_USAGE_KEY && l();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
}

/** Counts one successful own-key request. */
export function recordOwnKeyUse(kind: OwnKeyKind, now = Date.now()) {
  const log = readOwnKeyLog(now);
  log[kind].push(now);
  try {
    localStorage.setItem(OWN_KEY_USAGE_KEY, JSON.stringify(log));
  } catch {
    // Storage full or blocked: the limit simply can't be kept on this device.
  }
  listeners.forEach((l) => l());
}
