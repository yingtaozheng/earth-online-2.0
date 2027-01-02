// The hosted Game Master's database side (20270101_hosted_ai.sql): what ai_begin() lets through, what ai_finish()
// records, what players and the admin see. Runs the real migrations in PGlite (see testdb.ts).

import { beforeAll, describe, expect, it } from 'vitest';
import { testDb } from './testdb';

const OWNER = '00000000-0000-0000-0000-000000000001';
const FREE = '00000000-0000-0000-0000-000000000002';
const PRO = '00000000-0000-0000-0000-000000000003';
const BETA = '00000000-0000-0000-0000-000000000004';
const GUEST = '00000000-0000-0000-0000-000000000005';
const PHONE = 'phone-device-0123456789abcdef';
const LAPTOP = 'laptop-device-0123456789abcdef';

let t: Awaited<ReturnType<typeof testDb>>;
const admin = { user: OWNER, admin: true };
const begin = (uid: string, kind = 'checkin', device: string | null = PHONE, chars = 5000, ip: string | null = null) =>
  t.call('service', 'ai_begin', [uid, kind, device, chars, ip]);
const finish = (id: number, input: number, output: number, ok = true) => t.call('service', 'ai_finish', [id, input, output, ok]);
/** Moves a player's AI history back in time, past the request interval. */
const age = (uid: string, interval = '11 seconds') =>
  t.db.exec(`update public.ai_usage set started_at = started_at - interval '${interval}' where user_id = '${uid}'`);

beforeAll(async () => {
  t = await testDb(['20261230_player_numbers.sql', '20261231_restart_player_numbers.sql', '20261231_memberships.sql', '20270101_hosted_ai.sql', '20270101_hosted_ai_guests.sql', '20270101_guests_no_devices.sql', '20270102_sponsor_tier.sql']);
  await t.db.exec(`insert into auth.users (id, email, email_confirmed_at) values
    ('${OWNER}', 'owner@example.com', now()), ('${FREE}', 'free@example.com', now()),
    ('${PRO}', 'pro@example.com', now()), ('${BETA}', 'beta@example.com', now())`);
  await t.db.exec(`insert into auth.users (id, is_anonymous) values ('${GUEST}', true)`);
  await t.load();
  await t.load(); // running the migrations twice is harmless
  await t.call(admin, 'admin_grant', [PRO, 'pro', 365, 1, null]);
  await t.call(admin, 'admin_grant', [BETA, 'beta', 90, 1, null]);
}, 30_000);

describe('hosted AI', () => {
  it('shows a Free player their limits and usage', async () => {
    const u = await t.call({ user: FREE }, 'my_ai_usage', [PHONE]);
    expect(u).toMatchObject({ tier: 'free', enabled: true, sitePaused: false, blocked: false, model: 'luna', chars: 3000 });
    expect(u.limits).toEqual({ checkin: 2, quests: 1, rules: 10 });
    expect(u.used).toEqual({ checkin: 0, quests: 0, rules: 0 });
  });

  it('keeps ai_begin, ai_finish and the usage table away from players', async () => {
    await expect(t.as({ user: FREE }, `select public.ai_begin('${FREE}', 'checkin', null, 10, null)`)).rejects.toThrow(/permission denied/);
    await expect(t.as({ user: FREE }, `select public.ai_finish(1, 0, 0, true)`)).rejects.toThrow(/permission denied/);
    await expect(t.as({ user: FREE }, 'select * from public.ai_usage')).rejects.toThrow(/permission denied/);
    await expect(t.as({ user: FREE }, 'select * from public.ai_settings')).rejects.toThrow(/permission denied/);
    await expect(t.as('anon', `select public.my_ai_usage(null)`)).rejects.toThrow(/permission denied/);
  });

  it('lets a request through, records its cost, and enforces the interval', async () => {
    const first = await begin(FREE);
    expect(first).toMatchObject({ ok: true, tier: 'free', model: 'gpt-6-luna', reasoning: 'none', maxOutput: 1000 });
    expect(await begin(FREE)).toMatchObject({ ok: false, error: 'too_soon' });
    expect(Number(await finish(first.usageId, 4000, 1000))).toBeCloseTo(0.0009, 10); // 4000 × $0.10/M + 1000 × $0.50/M
    // Finishing twice changes nothing.
    expect(Number(await finish(first.usageId, 999999, 999999))).toBe(0);
  });

  it('counts check-ins over the last 7 days, not failures', async () => {
    await age(FREE);
    const failed = await begin(FREE);
    await finish(failed.usageId, 0, 0, false);
    await age(FREE);
    const second = await begin(FREE);
    await finish(second.usageId, 100, 100);
    await age(FREE);
    const third = await begin(FREE);
    expect(third).toMatchObject({ ok: false, error: 'limit', kind: 'checkin', limit: 2 });
    expect(Date.parse(third.resetAt)).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    // Quest suggestions have their own count.
    expect((await begin(FREE, 'quests')).ok).toBe(true);
    // A week later the check-ins are free again.
    await age(FREE, '7 days 1 minute');
    expect((await begin(FREE)).ok).toBe(true);
    expect((await t.call({ user: FREE }, 'my_ai_usage', [PHONE])).used.checkin).toBe(1);
  });

  it('refuses a prompt longer than the tier allows', async () => {
    await age(FREE, '1 minute');
    await t.db.exec(`update public.ai_usage set status = 'ok' where user_id = '${FREE}'`);
    expect(await begin(FREE, 'quests', PHONE, 3000 + 12000 + 1)).toMatchObject({ ok: false, error: 'too_long', chars: 3000 });
  });

  it('allows only so many requests at once, and gives up on ones stuck for two minutes', async () => {
    const running = await begin(BETA);
    expect(running.ok).toBe(true);
    await age(BETA); // past the interval, but still running
    expect(await begin(BETA, 'quests')).toMatchObject({ ok: false, error: 'busy' });
    await age(BETA, '3 minutes');
    const next = await begin(BETA, 'quests');
    expect(next.ok).toBe(true);
    const [stuck] = await t.db.query<{ status: string }>(`select status from public.ai_usage where id = ${running.usageId}`).then((r) => r.rows);
    expect(stuck.status).toBe('error');
    await finish(next.usageId, 10, 10);
  });

  it('applies a paid tier only on a counted device', async () => {
    const onPhone = await begin(PRO, 'checkin', PHONE);
    expect(onPhone).toMatchObject({ ok: true, tier: 'pro', model: 'gpt-6.1-terra' });
    await finish(onPhone.usageId, 10, 10);
    await age(PRO);
    const onLaptop = await begin(PRO, 'checkin', LAPTOP); // second device, the tier covers one
    expect(onLaptop).toMatchObject({ ok: true, tier: 'free', model: 'gpt-6-luna' });
    await finish(onLaptop.usageId, 10, 10);
    const summary = await t.call({ user: PRO }, 'my_ai_usage', [LAPTOP]);
    expect(summary).toMatchObject({ tier: 'free', deviceWaiting: true });
  });

  it('stops Free at its monthly cost cap and moves Pro to the cheaper model', async () => {
    await t.db.exec(`insert into public.ai_usage (user_id, kind, tier, model, input_price, output_price, status, cost_usd, started_at)
      values ('${FREE}', 'rules', 'free', 'gpt-6-luna', 0.1, 0.5, 'error', 0.05, now() - interval '20 seconds'),
             ('${PRO}', 'rules', 'pro', 'gpt-6.1-terra', 1, 5, 'error', 1.00, now() - interval '20 seconds')`);
    expect(await begin(FREE, 'rules')).toMatchObject({ ok: false, error: 'cost' });
    expect((await t.call({ user: FREE }, 'my_ai_usage', [PHONE])).costCapReached).toBe(true);
    await age(PRO);
    const pro = await begin(PRO, 'rules', PHONE);
    expect(pro).toMatchObject({ ok: true, tier: 'pro', model: 'gpt-6-luna' });
    await finish(pro.usageId, 10, 10);
    expect(await t.call({ user: PRO }, 'my_ai_usage', [PHONE])).toMatchObject({ model: 'luna', costCapReached: false });
  });

  it('gives Sponsor a copy of the Developer limits, and Developer outranks it', async () => {
    const cfg = await t.call(admin, 'admin_ai_settings');
    expect(cfg.tiers.sponsor).toEqual(cfg.tiers.developer);
    const { sponsor: _, ...tiers } = cfg.tiers;
    await expect(t.call(admin, 'admin_set_ai_settings', [{ ...cfg, tiers }])).rejects.toThrow(/tiers.sponsor.checkin must be a number/);
    const who = '00000000-0000-4000-8000-0000000000aa';
    await t.db.exec(`insert into auth.users (id, email, email_confirmed_at) values ('${who}', 'sponsor@example.com', now())`);
    await t.call(admin, 'admin_grant', [who, 'sponsor', null, 1, null]);
    expect(await t.call({ user: who }, 'my_ai_usage', [PHONE])).toMatchObject({ tier: 'sponsor', chars: 20000 });
    await t.call(admin, 'admin_grant', [who, 'developer', null, 1, null]);
    expect((await t.call({ user: who }, 'my_ai_usage', [PHONE])).tier).toBe('developer');
  });

  it('lets the admin change the settings, with a check on their shape', async () => {
    const cfg = await t.call(admin, 'admin_ai_settings');
    await expect(t.call(admin, 'admin_set_ai_settings', [{ ...cfg, tiers: { ...cfg.tiers, free: { ...cfg.tiers.free, checkin: 'two' } } }])).rejects.toThrow(/tiers.free.checkin must be a number/);
    await expect(t.call(admin, 'admin_set_ai_settings', [{ ...cfg, tiers: { ...cfg.tiers, beta: { ...cfg.tiers.beta, model: 'nope' } } }])).rejects.toThrow(/names no model/);
    await expect(t.call({ user: FREE }, 'admin_set_ai_settings', [cfg])).rejects.toThrow(/Admins only/);
    await t.call(admin, 'admin_set_ai_settings', [{ ...cfg, ipPerDay: 2 }]);
    expect((await t.call(admin, 'admin_ai_settings')).ipPerDay).toBe(2);
  });

  it('limits requests per IP address per day', async () => {
    await age(BETA, '1 minute');
    for (let i = 0; i < 2; i++) {
      const r = await begin(BETA, 'checkin', PHONE, 100, 'ip-hash-1');
      expect(r.ok).toBe(true);
      await finish(r.usageId, 1, 1);
      await age(BETA);
    }
    expect(await begin(BETA, 'checkin', PHONE, 100, 'ip-hash-1')).toMatchObject({ ok: false, error: 'ip' });
    const cfg = await t.call(admin, 'admin_ai_settings');
    await t.call(admin, 'admin_set_ai_settings', [{ ...cfg, ipPerDay: 30 }]);
  });

  it('lets the admin block one account', async () => {
    await t.call(admin, 'admin_set_ai_blocked', [BETA, true, 'testing']);
    expect(await begin(BETA)).toEqual({ ok: false, error: 'blocked' });
    expect((await t.call({ user: BETA }, 'my_ai_usage', [PHONE])).blocked).toBe(true);
    await t.call(admin, 'admin_set_ai_blocked', [BETA, false, null]);
    await age(BETA, '1 minute');
    expect((await begin(BETA)).error).not.toBe('blocked');
  });

  it('gives guests (anonymous accounts) the small guest allowance, whatever they hold', async () => {
    // Even an entitlement on a guest account changes nothing (redeeming is refused for guests anyway).
    await t.db.exec(`insert into public.entitlements (user_id, tier, source, max_devices, ends_at) values ('${GUEST}', 'pro', 'admin', 3, now() + interval '1 year')`);
    const u = await t.call({ user: GUEST }, 'my_ai_usage', [PHONE]);
    expect(u).toMatchObject({ tier: 'guest', deviceWaiting: false, model: 'luna', chars: 3000 });
    expect(u.limits).toEqual({ checkin: 1, quests: 1, rules: 3 });
    const first = await begin(GUEST);
    expect(first).toMatchObject({ ok: true, tier: 'guest', maxOutput: 1000 });
    await finish(first.usageId, 100, 100);
    await age(GUEST, '1 minute');
    expect(await begin(GUEST)).toMatchObject({ ok: false, error: 'limit', limit: 1, tier: 'guest' });
    // Guests never count as devices on anyone's list, even through my_membership.
    await t.call({ user: GUEST, anonymous: true }, 'my_membership', [PHONE, 'Phone']);
    expect((await t.db.query(`select count(*)::int as n from public.devices where user_id = '${GUEST}'`)).rows).toEqual([{ n: 0 }]);
    // The admin edits the guest allowance like any tier, and it is checked the same way.
    const cfg = await t.call(admin, 'admin_ai_settings');
    await expect(t.call(admin, 'admin_set_ai_settings', [{ ...cfg, tiers: { ...cfg.tiers, guest: { ...cfg.tiers.guest, rules: null } } }])).rejects.toThrow(/tiers.guest.rules must be a number/);
    await t.call(admin, 'admin_set_ai_settings', [{ ...cfg, tiers: { ...cfg.tiers, guest: { ...cfg.tiers.guest, checkin: 2 } } }]);
    expect((await begin(GUEST)).ok).toBe(true);
    const overview = await t.call(admin, 'admin_ai_overview');
    expect(overview.guests).toMatchObject({ accounts: 1, requests: 2 });
  });

  it('shows the admin costs and warnings, and stops everyone at the daily site cap', async () => {
    const values = Array.from({ length: 21 }, () => `('${BETA}', 'quests', 'beta', 'gpt-6-luna', 0.1, 0.5, 'error', 0, now() - interval '10 minutes')`);
    await t.db.exec(`insert into public.ai_usage (user_id, kind, tier, model, input_price, output_price, status, cost_usd, started_at) values ${values.join(', ')}`);
    let overview = await t.call(admin, 'admin_ai_overview');
    expect(overview.alerts.some((a: { kind: string; email: string }) => a.kind === 'burst' && a.email === 'beta@example.com')).toBe(true);
    expect(overview.alerts.some((a: { kind: string; email: string }) => a.kind === 'day_cost' && a.email === 'free@example.com')).toBe(true);
    expect(overview.topUsers[0].email).toBe('pro@example.com');

    await t.db.exec(`insert into public.ai_usage (user_id, kind, tier, model, input_price, output_price, status, cost_usd)
      values ('${OWNER}', 'checkin', 'free', 'gpt-6-luna', 0.1, 0.5, 'ok', 10)`);
    overview = await t.call(admin, 'admin_ai_overview');
    expect(overview).toMatchObject({ sitePaused: true });
    expect(overview.alerts.some((a: { kind: string }) => a.kind === 'site_paused')).toBe(true);
    expect(await begin(PRO)).toEqual({ ok: false, error: 'site_paused' });
    expect((await t.call({ user: PRO }, 'my_ai_usage', [PHONE])).sitePaused).toBe(true);

    const users = await t.call(admin, 'admin_list_users');
    const pro = users.find((u: { email: string }) => u.email === 'pro@example.com');
    expect(Number(pro.aiCostMonth)).toBeGreaterThan(1);
    expect(pro.aiBlocked).toBe(false);
    const log = await t.call(admin, 'admin_audit_log_recent', [50]);
    for (const action of ['set_ai_settings', 'block_ai', 'unblock_ai']) expect(log.map((a: { action: string }) => a.action)).toContain(action);
  });

  it('lists warnings for the email once per day, and only to the server', async () => {
    await expect(t.as({ user: FREE }, 'select public.ai_alerts_pending()')).rejects.toThrow(/permission denied/);
    await expect(t.as(admin, 'select public.ai_alerts()')).rejects.toThrow(/permission denied/);
    const pending = await t.call('service', 'ai_alerts_pending');
    const keys = pending.map((a: { key: string }) => a.key);
    expect(keys).toContain('site_paused');
    expect(keys).toContain(`burst:${BETA}`);
    await t.call('service', 'ai_alerts_sent', [JSON.stringify(pending.slice(0, 1))]);
    const left = await t.call('service', 'ai_alerts_pending');
    expect(left).toHaveLength(pending.length - 1);
    expect(left.map((a: { key: string }) => a.key)).not.toContain(pending[0].key);
    expect((await t.call(admin, 'admin_ai_overview')).emailed).toHaveLength(1);
    // Marking the same warning twice is harmless.
    await t.call('service', 'ai_alerts_sent', [JSON.stringify(pending.slice(0, 1))]);
  });

  it('can switch the hosted AI off for everyone', async () => {
    await t.db.exec(`delete from public.ai_usage where user_id = '${OWNER}'`);
    const cfg = await t.call(admin, 'admin_ai_settings');
    await t.call(admin, 'admin_set_ai_settings', [{ ...cfg, enabled: false }]);
    expect(await begin(PRO)).toEqual({ ok: false, error: 'disabled' });
  });
});
