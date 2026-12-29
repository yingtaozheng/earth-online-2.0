import { describe, expect, it } from 'vitest';
import { createInitialState } from '../data/defaults';
import { reducer } from '../state/store';
import type { CheckIn, CloudSave, GameState } from '../types';
import { isUntouched, mergeSaves, sameJson } from './merge';
import { normalizeState, toBackup, toCloud } from './save';
import { computeStats } from './scoring';

const start = createInitialState();
const base = toCloud(start);
/** Plays actions on one device, starting from the shared save. */
const play = (...actions: Parameters<typeof reducer>[1][]) => actions.reduce(reducer, start);
const task = (id: string, title = id) =>
  ({ type: 'saveTask', task: { id, title, statId: 'int', points: 1, repeat: 'weekly', createdAt: '' } }) as const;
const checkIn = (id: string, createdAt: string, str: number, weekId = '2026-10-05') => {
  const checkin: CheckIn = { id, weekId, createdAt, mode: 'manual', schedule: id, summary: '', changes: [], questions: [], applied: { str } };
  return { type: 'applyCheckIn' as const, checkin, completedTaskIds: [] };
};
const ids = (list: { id: string }[]) => list.map((x) => x.id);
const strength = (s: CloudSave) =>
  computeStats(s.baseStats, s.ledger.filter((e) => e.source === 'checkin')).str;

describe('mergeSaves', () => {
  it('keeps additions from both sides and honours deletions', () => {
    const a = toCloud(play(task('from-a'), { type: 'deleteTask', id: 'task-read' }));
    const b = toCloud(play(task('from-b')));
    const tasks = ids(mergeSaves(base, a, b).tasks);
    expect(tasks).toEqual(expect.arrayContaining(['from-a', 'from-b']));
    expect(tasks).not.toContain('task-read');
  });

  it('takes the side that changed, and never loses an edit to a deletion', () => {
    const renamed = toCloud(play(task('task-read', 'Read 50 pages'), { type: 'updateSettings', patch: { characterName: 'Ada' } }));
    const untouched = base;
    for (const merged of [mergeSaves(base, renamed, untouched), mergeSaves(base, untouched, renamed)]) {
      expect(merged.tasks.find((t) => t.id === 'task-read')?.title).toBe('Read 50 pages');
      expect(merged.settings.characterName).toBe('Ada');
    }
    const deleted = toCloud(play({ type: 'deleteTask', id: 'task-read' }));
    expect(ids(mergeSaves(base, deleted, renamed).tasks)).toContain('task-read');
  });

  it('keeps one check-in per week, the later one, and counts it once', () => {
    const a = toCloud(play(checkIn('early', '2026-10-10T08:00:00Z', 3)));
    const b = toCloud(play(checkIn('late', '2026-10-11T08:00:00Z', 1)));
    const merged = mergeSaves(base, a, b);
    expect(ids(merged.checkins)).toEqual(['late']);
    expect(strength(merged)).toBe(strength(base) + 1);
  });

  it('finds the same week even if the other device changed the week start', () => {
    const a = toCloud(play(checkIn('early', '2026-10-10T08:00:00Z', 3)));
    const b = toCloud(play(checkIn('late', '2026-10-11T08:00:00Z', 1), { type: 'updateSettings', patch: { weekStartsOn: 0 } }));
    const merged = mergeSaves(base, a, b);
    expect(merged.settings.weekStartsOn).toBe(0);
    expect(ids(merged.checkins)).toEqual(['late']);
  });

  it('counts a task or achievement finished on both devices once', () => {
    const a = toCloud(play({ type: 'completeTask', id: 'task-read' }, checkIn('a', '2026-10-10T08:00:00Z', 1)));
    const b = toCloud(play({ type: 'completeTask', id: 'task-read' }, checkIn('b', '2026-10-17T08:00:00Z', 1, '2026-10-12')));
    const refs = mergeSaves(base, a, b).ledger.filter((e) => e.source !== 'checkin').map((e) => e.refId);
    expect(refs).toContain('task-read');
    expect(new Set(refs).size).toBe(refs.length);
  });

  it('settles: once one device has merged, the other adopts the result unchanged', () => {
    const a = toCloud(play(task('from-a'), checkIn('a', '2026-10-10T08:00:00Z', 1)));
    const b = toCloud(play(task('from-b'), checkIn('b', '2026-10-17T08:00:00Z', 1, '2026-10-12')));
    const merged = mergeSaves(base, a, b);
    expect(sameJson(mergeSaves(base, b, merged), merged)).toBe(true);
    expect(sameJson(mergeSaves(b, b, merged), merged)).toBe(true);
    expect(sameJson(mergeSaves(merged, merged, merged), merged)).toBe(true);
  });

  it('ignores the key order that Postgres hands back', () => {
    const shuffled = JSON.parse(JSON.stringify(base), (_k, v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v,
    );
    expect(sameJson(base, shuffled)).toBe(true);
    expect(sameJson(base, { ...shuffled, seed: 99 })).toBe(false);
  });
});

describe('cloud actions', () => {
  const withKey = (s: GameState) => reducer(s, { type: 'updateAi', provider: 'gemini', key: 'SECRET' });

  it('never uploads AI keys, and keeps them when a cloud save comes in', () => {
    const state = withKey(start);
    expect(JSON.stringify(toCloud(state))).not.toContain('SECRET');
    const remote = toCloud(play(task('from-b')));
    for (const type of ['mergeCloud', 'adoptCloud'] as const) {
      const next = reducer(state, { type, userId: 'u', version: 4, remote });
      expect(next.settings.ai.keys.gemini).toBe('SECRET');
      expect(ids(next.tasks)).toContain('from-b');
      expect(next.sync).toMatchObject({ userId: 'u', version: 4 });
    }
  });

  it('keeps the link across a reload, but not in backups or after signing out', () => {
    const linked = reducer(start, { type: 'linkCloud', userId: 'u', version: 1, base });
    expect(normalizeState(JSON.parse(JSON.stringify(linked))).sync?.version).toBe(1);
    expect(toBackup(linked).sync).toBeUndefined();
    expect(reducer(linked, { type: 'unlinkCloud' }).sync).toBeUndefined();
  });

  it('does not treat another account’s save as the shared starting point', () => {
    const linked = reducer(play(task('mine')), { type: 'linkCloud', userId: 'other', version: 1, base: toCloud(play(task('mine'))) });
    const next = reducer(linked, { type: 'mergeCloud', userId: 'u', version: 1, remote: base });
    expect(ids(next.tasks)).toContain('mine');
  });

  it('recognises a device where nothing has happened yet', () => {
    expect(isUntouched(toCloud(createInitialState()))).toBe(true);
    expect(isUntouched(toCloud(play(task('x'))))).toBe(false);
  });
});

describe('sign-in links', async () => {
  const { signInReturn } = await import('./cloud');
  it('tells a returning sign-in link from an ordinary tab', () => {
    const base = 'https://earthlog.online/';
    expect(signInReturn(`${base}#settings`)).toBeNull();
    expect(signInReturn(base)).toBeNull();
    expect(signInReturn(`${base}#access_token=abc&refresh_token=r&expires_in=3600&token_type=bearer&type=magiclink`)).toBe('session');
    expect(signInReturn(`${base}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid`)).toBe('error');
    expect(signInReturn(`${base}?error_description=nope`)).toBe('error');
  });
});
