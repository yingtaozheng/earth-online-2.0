import { beforeAll, describe, expect, it } from 'vitest';
import { testDb } from './testdb';

// The saves and profiles access rules (schema.sql, 20270101_guests_no_saves.sql), run in PGlite.
const ME = '00000000-0000-0000-0000-0000000000a1';
const OTHER = '00000000-0000-0000-0000-0000000000a2';
const GUEST = '00000000-0000-0000-0000-0000000000a3';

let t: Awaited<ReturnType<typeof testDb>>;

beforeAll(async () => {
  t = await testDb(['20261230_player_numbers.sql']);
  await t.load();
  await t.db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values ('${ME}', 'me@example.com', now()), ('${OTHER}', 'o@example.com', now());
    insert into auth.users (id, is_anonymous) values ('${GUEST}', true);
    create table public.saves (
      user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
      data jsonb not null, version bigint not null default 1, updated_at timestamptz not null default now());
    alter table public.saves enable row level security;
    revoke all on public.saves from anon, authenticated;
    grant select, insert, update on public.saves to authenticated;
  `);
  await t.db.exec((await import('node:fs')).readFileSync(new URL('./migrations/20270101_guests_no_saves.sql', import.meta.url), 'utf8'));
  await t.db.exec(`insert into public.saves (user_id, data) values ('${OTHER}', '{}')`);
});

describe('saves access', () => {
  it('lets a player write and read only their own save', async () => {
    await t.as({ user: ME }, `insert into public.saves (data) values ('{"a":1}')`);
    expect(await t.as({ user: ME }, 'select user_id from public.saves')).toEqual([{ user_id: ME }]);
    await expect(t.as({ user: ME }, `insert into public.saves (user_id, data) values ('${GUEST}', '{}')`)).rejects.toThrow(/row-level security/);
  });

  it('keeps guests (anonymous accounts) out of the saves table', async () => {
    await expect(t.as({ user: GUEST, anonymous: true }, `insert into public.saves (data) values ('{}')`)).rejects.toThrow(/row-level security/);
    expect(await t.as({ user: GUEST, anonymous: true }, 'select user_id from public.saves')).toEqual([]);
  });

  it('shows players only their own profile, and guests none', async () => {
    await t.db.exec(`insert into public.profiles (user_id, player_no) values ('${GUEST}', 999) on conflict do nothing`);
    expect(await t.as({ user: ME }, 'select user_id from public.profiles')).toEqual([{ user_id: ME }]);
    expect(await t.as({ user: GUEST, anonymous: true }, 'select user_id from public.profiles')).toEqual([]);
  });
});
