// Runs the real migrations in PGlite (Postgres compiled to WebAssembly) with a small stand-in for Supabase's
// `auth` schema, then calls the functions the way the app and the admin console do: as the `authenticated` role
// with a token's claims set, so the access rules are tested too.

import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const sql = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');

const AUTH_STANDIN = `
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (
    id uuid primary key, email text, email_confirmed_at timestamptz, is_anonymous boolean default false,
    created_at timestamptz default now(), last_sign_in_at timestamptz, raw_app_meta_data jsonb default '{}'
  );
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;
`;

const OWNER = '00000000-0000-0000-0000-000000000001';
const ALICE = '00000000-0000-0000-0000-000000000002';
const BOB = '00000000-0000-0000-0000-000000000003';
const NEWBIE = '00000000-0000-0000-0000-000000000004'; // has not confirmed the email yet

let db: PGlite;

/** Runs `query` as a signed-in player (or the admin), the way PostgREST does. */
async function as<T = Record<string, unknown>>(user: string | null, query: string, params: unknown[] = [], admin = false) {
  const claims = user ? JSON.stringify({ sub: user, role: 'authenticated', app_metadata: admin ? { role: 'admin' } : {} }) : '';
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
    await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
    return (await tx.query<T>(query, params)).rows;
  });
}
const call = async (user: string, fn: string, args: unknown[] = [], admin = false) => {
  const marks = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await as<{ r: unknown }>(user, `select public.${fn}(${marks}) as r`, args, admin);
  return row.r as any; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const admin = (fn: string, args: unknown[] = []) => call(OWNER, fn, args, true);
const makeCodes = async (args: unknown[]) =>
  (await as<{ code: string }>(OWNER, `select code from public.admin_create_license_keys(${args.map((_, i) => `$${i + 1}`).join(', ')}) as code`, args, true)).map((r) => r.code);

const DEVICE_A = 'device-a-0123456789abcdef';
const DEVICE_B = 'device-b-0123456789abcdef';

beforeAll(async () => {
  db = new PGlite();
  await db.exec(AUTH_STANDIN);
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at, created_at) values
      ('${OWNER}', 'owner@example.com', now(), now() - interval '3 days'),
      ('${ALICE}', 'alice@example.com', now(), now() - interval '2 days'),
      ('${BOB}', 'bob@example.com', now(), now() - interval '1 day');
    insert into auth.users (id, email) values ('${NEWBIE}', 'newbie@example.com');
  `);
  for (const file of ['20261230_player_numbers.sql', '20261231_restart_player_numbers.sql', '20261231_memberships.sql']) {
    await db.exec(sql(`migrations/${file}`));
  }
  // Running it twice must be harmless.
  await db.exec(sql('migrations/20261231_memberships.sql'));
  // Later migrations change it; run after the repeat, as the live project did.
  await db.exec(sql('migrations/20270102_sponsor_tier.sql'));
  await db.exec(sql('migrations/20270102_sponsor_tier.sql'));
}, 30_000);

describe('memberships', () => {
  it('starts everyone on Free and lists the device it was asked from', async () => {
    const m = await call(ALICE, 'my_membership', [DEVICE_A, 'Chrome on macOS']);
    expect(m).toMatchObject({ tier: 'free', maxDevices: null, deviceActive: true });
    expect(m.devices).toHaveLength(1);
    expect(m.devices[0]).toMatchObject({ label: 'Chrome on macOS', thisDevice: true, active: true });
    // Seen again: still one device.
    expect((await call(ALICE, 'my_membership', [DEVICE_A, 'Chrome on macOS'])).devices).toHaveLength(1);
  });

  it('keeps the tables closed to players and the functions closed to signed-out visitors', async () => {
    await expect(as(ALICE, 'select * from public.entitlements')).rejects.toThrow(/permission denied/);
    await expect(as(ALICE, 'select * from public.license_keys')).rejects.toThrow(/permission denied/);
    await expect(as(null, `select public.my_membership('x')`)).rejects.toThrow(/permission denied/);
    await expect(as(ALICE, `select public.random_license_key()`)).rejects.toThrow(/permission denied/);
  });

  it('lets only the admin make codes', async () => {
    await expect(call(ALICE, 'admin_list_users')).rejects.toThrow(/Admins only/);
    await expect(as(ALICE, `select public.admin_create_license_keys(1, 'pro')`)).rejects.toThrow(/Admins only/);
    const codes = await makeCodes([3, 'pro', 30, 1, 1, null, 'friends']);
    expect(codes).toHaveLength(3);
    for (const code of codes) expect(code).toMatch(/^EARTH-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(new Set(codes).size).toBe(3);
    // Only hashes are stored.
    const stored = await db.query<{ code_hash: string; hint: string }>('select code_hash, hint from public.license_keys');
    expect(stored.rows.some((r) => codes.some((c) => r.code_hash.includes(c.replace(/-/g, ''))))).toBe(false);
    expect(stored.rows.map((r) => r.hint).sort()).toEqual(codes.map((c) => c.slice(-4)).sort());
  });

  it('redeems a code typed loosely, once, for someone with a confirmed email', async () => {
    const [code] = await makeCodes([1, 'pro', 30, 1, 1, null, null]);
    expect(await call(NEWBIE, 'redeem_license_key', [code, null])).toEqual({ ok: false, error: 'email' });

    const loose = ` ${code.toLowerCase().replace(/-/g, ' ')} `;
    const result = await call(ALICE, 'redeem_license_key', [loose, DEVICE_A]);
    expect(result.ok).toBe(true);
    expect(result.membership).toMatchObject({ tier: 'pro', source: 'redeem', maxDevices: 1, deviceActive: true });
    const days = (Date.parse(result.membership.endsAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);

    expect(await call(ALICE, 'redeem_license_key', [code, null])).toEqual({ ok: false, error: 'already' });
    expect(await call(BOB, 'redeem_license_key', [code, null])).toEqual({ ok: false, error: 'used' });
  });

  it('counts a paid tier on the first devices only, and lets a device go once every 30 days', async () => {
    const second = await call(ALICE, 'my_membership', [DEVICE_B, 'Safari on iPhone']);
    expect(second.deviceActive).toBe(false);
    expect(second.devices.map((d: { active: boolean }) => d.active)).toEqual([true, false]);

    const firstId = second.devices[0].id;
    const removed = await call(ALICE, 'remove_my_device', [firstId, DEVICE_B]);
    expect(removed.ok).toBe(true);
    expect(removed.membership.deviceActive).toBe(true);
    expect(removed.membership.nextUnbindAt).toBeTruthy();

    const back = await call(ALICE, 'my_membership', [DEVICE_A, 'Chrome on macOS']);
    expect(back.deviceActive).toBe(false); // the old device came back, but its place was given away
    // Removing the active device again is too soon; removing the waiting one is always fine.
    const activeId = back.devices.find((d: { active: boolean }) => d.active).id;
    expect(await call(ALICE, 'remove_my_device', [activeId, null])).toMatchObject({ ok: false, error: 'wait' });
    const waitingId = back.devices.find((d: { active: boolean }) => !d.active).id;
    expect((await call(ALICE, 'remove_my_device', [waitingId, null])).ok).toBe(true);
    // Someone else's device is not theirs to remove.
    const bobs = await call(BOB, 'my_membership', [DEVICE_A, 'Firefox on Windows']);
    expect(await call(ALICE, 'remove_my_device', [bobs.devices[0].id, null])).toEqual({ ok: false, error: 'missing' });
  });

  it('does not count a paid tier for a caller that names no listed device, and lists at most 10', async () => {
    expect((await call(ALICE, 'my_membership', [null, null])).deviceActive).toBe(false);
    for (let i = 0; i < 12; i++) await call(ALICE, 'my_membership', [`spare-device-${i}-0123456789`, 'Spare']);
    const crowded = await call(ALICE, 'my_membership', ['one-too-many-0123456789', 'Late']);
    expect(crowded.devices).toHaveLength(10);
    expect(crowded.deviceActive).toBe(false);
    await db.exec(`delete from public.devices where user_id = '${ALICE}' and label in ('Spare', 'Late')`);
    // The admin's view has no "this device".
    expect((await admin('admin_user_detail', [ALICE])).membership.deviceActive).toBe(true);
  });

  it('pauses redeeming after five wrong codes in a row', async () => {
    const [good] = await makeCodes([1, 'beta', 90, 1, 1, null, null]);
    // Bob's "used" attempt above was the first failure; four more make five.
    for (let i = 0; i < 4; i++) {
      expect((await call(BOB, 'redeem_license_key', [`EARTH-2222-2222-222${i + 2}`, null])).error).toBe('invalid');
    }
    const locked = await call(BOB, 'redeem_license_key', [good, null]);
    expect(locked).toMatchObject({ ok: false, error: 'locked' });
    expect(Date.parse(locked.retryAt)).toBeGreaterThan(Date.now() + 14 * 60_000);
    // Fifteen minutes later it works.
    await db.exec(`update public.redemptions set at = at - interval '16 minutes' where user_id = '${BOB}'`);
    expect(await call(BOB, 'redeem_license_key', [good, null])).toMatchObject({ ok: true, membership: { tier: 'beta' } });
  });

  it('refuses revoked and expired codes', async () => {
    const [revoked, expired] = await makeCodes([2, 'pro', null, 2, 1, null, null]);
    const keys = await admin('admin_list_license_keys');
    const revokedId = keys.find((k: { hint: string }) => k.hint === revoked.slice(-4)).id;
    await admin('admin_revoke_license_key', [revokedId]);
    expect(await call(BOB, 'redeem_license_key', [revoked, null])).toEqual({ ok: false, error: 'revoked' });
    await db.exec(`update public.license_keys set expires_at = now() - interval '1 day' where hint = '${expired.slice(-4)}'`);
    expect(await call(BOB, 'redeem_license_key', [expired, null])).toEqual({ ok: false, error: 'expired' });
  });

  it('gives the highest active tier and lets the admin change it', async () => {
    const id = await admin('admin_grant', [ALICE, 'developer', null, 3, 'owner friend']);
    expect(await call(ALICE, 'my_membership', [null, null])).toMatchObject({ tier: 'developer', endsAt: null, maxDevices: 3 });
    await admin('admin_update_entitlement', [id, null, null, false, 'revoked', null]);
    expect((await call(ALICE, 'my_membership', [null, null])).tier).toBe('pro');
    const extended = new Date(Date.now() + 365 * 86_400_000).toISOString();
    const pro = (await admin('admin_user_detail', [ALICE])).entitlements.find((e: { tier: string }) => e.tier === 'pro');
    await admin('admin_update_entitlement', [pro.id, null, extended, false, null, 2]);
    const after = await call(ALICE, 'my_membership', [null, null]);
    expect(after).toMatchObject({ tier: 'pro', maxDevices: 2 });
    expect(Math.abs(Date.parse(after.endsAt) - Date.parse(extended))).toBeLessThan(1000);
  });

  it('ranks Sponsor above Pro and below Developer, and makes Sponsor codes', async () => {
    const sponsor = await admin('admin_grant', [BOB, 'sponsor', null, 1, null]);
    expect((await call(BOB, 'my_membership', [null, null])).tier).toBe('sponsor');
    const dev = await admin('admin_grant', [BOB, 'developer', null, 1, null]);
    expect((await call(BOB, 'my_membership', [null, null])).tier).toBe('developer');
    await admin('admin_update_entitlement', [dev, null, null, false, 'revoked', null]);
    await admin('admin_update_entitlement', [sponsor, null, null, false, 'revoked', null]);
    const [code] = await makeCodes([1, 'sponsor', 30, 1, 1, null, null]);
    expect(code).toMatch(/^EARTH-/);
  });

  it('lists players with their number, tier and note, and logs every admin action', async () => {
    await admin('admin_set_note', [BOB, 'Beta Tester 01']);
    const users = await admin('admin_list_users');
    expect(users.map((u: { playerNo: number | null }) => u.playerNo)).toEqual([1, 2, 3, null]);
    expect(users.find((u: { userId: string }) => u.userId === BOB)).toMatchObject({ tier: 'beta', note: 'Beta Tester 01', devices: 1, failedRedeems24h: 7 });
    expect(users.find((u: { userId: string }) => u.userId === ALICE)).toMatchObject({ tier: 'pro', maxDevices: 2 });

    expect(await admin('admin_reset_devices', [BOB, null])).toBe(1);
    const log = await admin('admin_audit_log_recent', [100]);
    const actions = log.map((a: { action: string }) => a.action);
    for (const action of ['create_license_keys', 'revoke_license_key', 'grant', 'update_entitlement', 'set_note', 'reset_devices']) {
      expect(actions).toContain(action);
    }
    expect(log[0]).toMatchObject({ action: 'reset_devices', admin: 'owner@example.com', target: 'bob@example.com', targetPlayerNo: 3 });
    const keys = await admin('admin_list_license_keys');
    expect(keys.some((k: { redeemedBy: string[] }) => k.redeemedBy.includes('#0002'))).toBe(true);
  });

  it('restarts player numbers from the console', async () => {
    await db.exec(`delete from auth.users where id = '${OWNER}'`); // a deleted test account
    await db.exec(`insert into auth.users (id, email, email_confirmed_at, created_at) values ('${OWNER}', 'owner@example.com', now(), now())`);
    expect(await admin('admin_restart_player_numbers')).toBe(3);
    const numbers = await db.query<{ user_id: string; player_no: number }>('select user_id, player_no from public.profiles order by player_no');
    expect(numbers.rows.map((r) => [r.user_id, Number(r.player_no)])).toEqual([[ALICE, 1], [BOB, 2], [OWNER, 3]]);
  });
});
