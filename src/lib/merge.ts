// Combining two devices' saves. `base` is the last version both agreed on, so
// it tells a deletion on one side from an addition on the other.

import type { CheckIn, CloudSave, LedgerEvent } from '../types';
import { createInitialState } from '../data/defaults';
import { alignWeeks, normalizeState, toCloud } from './save';

/** Deep equality that ignores key order (Postgres reorders keys) and treats `undefined` as missing. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameJson(x[k], y[k]));
}

/** Three-way pick: whichever side changed wins; if both did, this device wins, but an edit always beats a deletion. */
function pick<T>(base: T | undefined, local: T | undefined, remote: T | undefined): T | undefined {
  if (sameJson(local, remote) || sameJson(remote, base)) return local;
  if (sameJson(local, base)) return remote;
  return local ?? remote;
}

function mergeFields<T extends object>(base: T | undefined, local: T, remote: T): T {
  const out = { ...remote, ...local };
  for (const key of Object.keys(out) as (keyof T)[]) out[key] = pick(base?.[key], local[key], remote[key])!;
  return out;
}

function mergeList<T extends { id: string }>(base: T[] | undefined, local: T[], remote: T[]): T[] {
  const byId = (list: T[] = []) => new Map(list.map((x) => [x.id, x]));
  const [b, l, r] = [byId(base), byId(local), byId(remote)];
  // The cloud's order first: once one device has merged, the others settle on its result instead of reshuffling it.
  return [...new Set([...r.keys(), ...l.keys()])]
    .map((id) => pick(b.get(id), l.get(id), r.get(id)))
    .filter((x) => x !== undefined);
}

/** One check-in per week: when both devices did one, the later one replaces the other, just as on a single device. */
function oneCheckInPerWeek(checkins: CheckIn[], ledger: LedgerEvent[]) {
  const latest = new Map<string, CheckIn>();
  for (const c of checkins) {
    const other = latest.get(c.weekId);
    if (!other || c.createdAt > other.createdAt) latest.set(c.weekId, c);
  }
  const kept = checkins.filter((c) => latest.get(c.weekId) === c);
  const dropped = new Set(checkins.filter((c) => !kept.includes(c)).map((c) => c.id));
  return { checkins: kept, ledger: ledger.filter((e) => !(e.source === 'checkin' && dropped.has(e.refId ?? ''))) };
}

/** The same task or achievement, finished on both devices, counts once. Expects events in time order. */
function dropRepeats(ledger: LedgerEvent[], save: CloudSave) {
  const once = new Set(save.tasks.filter((t) => t.repeat === 'once').map((t) => t.id));
  const seen = new Set<string>();
  return ledger.filter((e) => {
    if ((e.source !== 'task' && e.source !== 'achievement') || !e.refId) return true;
    const key = `${e.source} ${e.refId} ${e.source === 'task' && !once.has(e.refId) ? e.weekId : ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const clean = (save: CloudSave) => toCloud(normalizeState(save));

export function mergeSaves(rawBase: CloudSave | null, localSave: CloudSave, rawRemote: CloudSave): CloudSave {
  let base = rawBase && clean(rawBase);
  let local = localSave;
  let remote = clean(rawRemote);

  // Week ids can only be compared on one grid, so settle the week start first.
  const settings = mergeFields(base?.settings, local.settings, remote.settings);
  const regrid = (s: CloudSave) => alignWeeks({ ...s, settings: { ...s.settings, weekStartsOn: settings.weekStartsOn } });
  base = base && regrid(base);
  local = regrid(local);
  remote = regrid(remote);

  const merged: CloudSave = {
    version: 1,
    seed: Math.max(local.seed, remote.seed),
    settings,
    baseStats: mergeFields(base?.baseStats, local.baseStats, remote.baseStats),
    rules: mergeList(base?.rules, local.rules, remote.rules),
    tasks: mergeList(base?.tasks, local.tasks, remote.tasks),
    achievements: mergeList(base?.achievements, local.achievements, remote.achievements),
    ledger: mergeList(base?.ledger, local.ledger, remote.ledger),
    checkins: mergeList(base?.checkins, local.checkins, remote.checkins),
    suggestions: mergeList(base?.suggestions, local.suggestions, remote.suggestions),
  };
  // Order matters to stats (they stop at 0), and both devices must end up with the same one.
  const byTime = (a: LedgerEvent, b: LedgerEvent) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1);
  const { checkins, ledger } = oneCheckInPerWeek(merged.checkins, merged.ledger.sort(byTime));
  return { ...merged, checkins, ledger: dropRepeats(ledger, merged) };
}

/** Nothing here worth keeping: a device where the game was only just opened. */
export function isUntouched(save: CloudSave): boolean {
  const fresh = toCloud(createInitialState());
  const essence = (s: CloudSave) => ({
    ...s,
    settings: null,
    tasks: s.tasks.map((t) => ({ ...t, createdAt: '' })), // stamped when the app first ran
  });
  return sameJson(essence(save), essence(fresh));
}
