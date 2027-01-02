// Browser smoke test: serves the production build and clicks through the whole
// app in a real browser, with the AI services and the sync server mocked. Run with `npm run smoke`
// (after `npm run build`), or as part of `npm run nightly`.
//
//   SMOKE_BROWSER=chrome|msedge   browser channel (default: tries chrome, then msedge)
//   SMOKE_SHOTS=<dir>             also save a screenshot of every screen there
//   SMOKE_HEADED=1                watch it run

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';

// What the app must show as its version (data/app.ts reads the same file at build time).
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const SHOTS = process.env.SMOKE_SHOTS;
const STORAGE_KEY = 'earth-online/v1';
/** Not a real address: every request to it is answered by mockCloud. */
const CLOUD_URL = 'https://smoke-cloud.example';
const STAT_IDS = ['int', 'str', 'vit', 'cre', 'soc', 'dis'];

// ---------- helpers ----------

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function mondayOf(date, weeksAgo = 0) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * weeksAgo);
  return d;
}
const dayBefore = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);

let step = 'startup';
const failures = [];
function check(condition, message) {
  if (condition) return;
  failures.push(`${step}: ${message}`);
  console.log(`  ✗ ${message}`);
}
function begin(name) {
  step = name;
  console.log(`• ${name}`);
}

async function launch() {
  const channels = process.env.SMOKE_BROWSER ? [process.env.SMOKE_BROWSER] : ['chrome', 'msedge'];
  let lastError;
  for (const channel of channels) {
    try {
      return await chromium.launch({ channel, headless: !process.env.SMOKE_HEADED });
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`No browser found (tried ${channels.join(', ')}). ${lastError?.message ?? ''}`);
}

/** A save with history on a Sunday week grid while the setting says Monday: the case that used to flatten the chart. */
function seededSave(skin) {
  const now = new Date();
  const thisWeek = mondayOf(now);
  const lastWeek = mondayOf(now, 1);
  const twoAgo = mondayOf(now, 2);
  const event = (id, week, source, deltas, refId) => ({
    id,
    at: week.toISOString(),
    weekId: localDate(week),
    source,
    refId,
    title: `Seeded ${source}`,
    deltas,
  });
  const checkin = (id, week, applied) => ({
    id,
    weekId: localDate(week),
    createdAt: week.toISOString(),
    mode: 'manual',
    schedule: 'Mon: gym after work\nWed: dinner with Sam',
    summary: '',
    changes: [],
    questions: [],
    applied,
  });
  return {
    version: 1,
    settings: {
      characterName: 'Smoke Tester',
      openaiApiKey: 'sk-smoke-test',
      model: 'gpt-5-mini',
      weekStartsOn: 1,
      weeklyCapPerStat: 3,
      theme: 'auto',
      skin,
      startedAt: mondayOf(now, 3).toISOString(),
    },
    baseStats: { int: 10, str: 10, vit: 10, cre: 10, soc: 10, dis: 10 },
    ledger: [
      // Sunday-grid ids (one day before the Monday week they belong to).
      event('e1', dayBefore(twoAgo), 'checkin', { str: 2, soc: -1 }, 'c1'),
      event('e2', dayBefore(lastWeek), 'checkin', { int: 3, str: 1 }, 'c2'),
      event('e3', thisWeek, 'adjust', { vit: 1 }),
    ],
    checkins: [checkin('c1', dayBefore(twoAgo), { str: 2, soc: -1 }), checkin('c2', dayBefore(lastWeek), { int: 3, str: 1 })],
  };
}

const MOCK_ANALYSIS = {
  summary: 'A sturdy week, adventurer.',
  changes: [
    { statId: 'str', delta: 2, reason: 'Two gym sessions' },
    { statId: 'luck', delta: 9, reason: 'Not a real stat, must be dropped' },
  ],
  questions: [{ statId: 'soc', question: 'Did you meet anyone in person?', yesDelta: 1, noDelta: -1 }],
  completedTaskIds: [],
};
const MOCK_QUESTS = {
  quests: [
    { title: 'Invite Sam for a walk', statId: 'soc', points: 2, repeat: 'once', reason: 'Social is your weakest stat.' },
    { title: 'Sketch for 20 minutes', statId: 'cre', points: 1, repeat: 'weekly', reason: 'No creative time lately.' },
  ],
};

/** Each AI service in its own request and reply format. Nothing leaves the machine. */
async function mockOtherAis(context) {
  const answer = (body) => JSON.stringify(JSON.stringify(body).includes('"quests"') ? MOCK_QUESTS : MOCK_ANALYSIS);
  await context.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const request = route.request();
    check(request.headers()['x-goog-api-key'] === 'gemini-smoke', 'Gemini call without the key header');
    if (request.method() === 'GET') {
      return route.fulfill({ json: { models: [{ name: 'models/gemini-smoke-model', supportedGenerationMethods: ['generateContent'] }] } });
    }
    const body = request.postDataJSON();
    check(Boolean(body.generationConfig?.responseFormat?.text?.schema), 'Gemini call without a schema');
    await route.fulfill({ json: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: answer(body) }] } }] } });
  });
  await context.route('https://api.anthropic.com/**', async (route) => {
    const request = route.request();
    check(request.headers()['x-api-key'] === 'claude-smoke', 'Claude call without the key header');
    if (request.method() === 'GET') return route.fulfill({ json: { data: [{ id: 'claude-smoke-model' }] } });
    const body = request.postDataJSON();
    check(Boolean(body.output_config?.format?.schema), 'Claude call without a schema');
    await route.fulfill({ json: { stop_reason: 'end_turn', content: [{ type: 'text', text: answer(body) }] } });
  });
}

/** A stand-in for Supabase: email codes plus one row, shared by every device that uses the same `db`. */
async function mockCloud(context, db) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const user = { id: '00000000-0000-0000-0000-00000000000a', email: 'smoke@example.com', aud: 'authenticated', app_metadata: db.admin ? { role: 'admin' } : {} };
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, exp })}.${part('sig')}`;
  // A guest: the anonymous account Earth Online AI makes for a signed-out player.
  const guest = { id: '00000000-0000-0000-0000-00000000000b', email: '', aud: 'authenticated', is_anonymous: true, app_metadata: { provider: 'anonymous' } };
  const guestToken = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: guest.id, exp, is_anonymous: true })}.${part('sig')}`;

  db.link = `access_token=${token}&expires_in=3600&expires_at=${exp}&refresh_token=r&token_type=bearer&type=magiclink`;
  await context.route(`${CLOUD_URL}/**`, async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const reply = (json, status = 200) => route.fulfill({ status, headers: cors, json });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const asGuest = request.headers().authorization === `Bearer ${guestToken}`;
    if (pathname.endsWith('/signup')) {
      check(!request.postDataJSON()?.email, 'a guest sign-up sent an email address');
      db.guests = (db.guests ?? 0) + 1;
      return reply({ access_token: guestToken, refresh_token: 'g', token_type: 'bearer', expires_in: 3600, expires_at: exp, user: guest });
    }
    if (pathname.endsWith('/otp')) {
      if (db.emailLimit) return reply({ code: 429, error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' }, 429);
      const { options } = JSON.parse(request.postData() || '{}');
      check(String(request.url()).includes('redirect_to=') || Boolean(options?.email_redirect_to), 'sign-in link would not lead back to the game');
      return reply({});
    }
    if (pathname.endsWith('/user')) {
      check(request.headers().authorization === `Bearer ${token}`, 'user lookup without the link token');
      return reply(user);
    }
    if (pathname.endsWith('/verify')) {
      if (request.postDataJSON().token !== '12345678') return reply({ code: 403, msg: 'Token has expired or is invalid' }, 403);
      return reply({ access_token: token, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp, user });
    }
    if (pathname.endsWith('/logout')) {
      // A slow sign-out: the device must already be unlinked by the time the screen says "Signed out".
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return route.fulfill({ status: 204, headers: cors });
    }
    if (pathname.endsWith('/functions/v1/game-master')) {
      check(asGuest || request.headers().authorization === `Bearer ${token}`, 'Earth Online AI request without a session');
      const body = request.postDataJSON();
      check(/^[0-9a-f]{32}$/.test(body.device ?? ''), 'Earth Online AI request without the device ID');
      const usage = aiUsage(db, asGuest);
      if (usage.used[body.kind] >= usage.limits[body.kind]) {
        return reply({ error: 'limit', kind: body.kind, limit: usage.limits[body.kind], tier: usage.tier, resetAt: new Date(Date.now() + 5 * 86_400_000).toISOString() }, 429);
      }
      (asGuest ? db.guestUsed : db.aiUsed)[body.kind]++;
      const payload = body.schemaName === 'quest_suggestions' ? MOCK_QUESTS : MOCK_ANALYSIS;
      return reply({ text: JSON.stringify(payload), model: 'gpt-6-luna', tier: usage.tier, usage: aiUsage(db, asGuest) });
    }
    if (pathname.endsWith('/rest/v1/profiles')) {
      check(request.headers().authorization === `Bearer ${token}`, 'profile request without the session');
      return reply(db.profile ? [db.profile] : []);
    }
    if (pathname.endsWith('/rest/v1/rpc/my_ai_usage') && asGuest) return reply(aiUsage(db, true));
    if (pathname.includes('/rest/v1/rpc/')) {
      check(request.headers().authorization === `Bearer ${token}`, 'membership request without the session');
      return reply(membershipRpc(db, pathname.split('/').pop(), request.postDataJSON() ?? {}));
    }
    if (pathname.endsWith('/rest/v1/saves')) {
      check(request.headers().authorization === `Bearer ${token}`, 'save request without the session');
      if (request.method() === 'GET') return reply(db.row ? [db.row] : []);
      const text = request.postData();
      check(!text.includes('smoke-secret'), 'an AI key was uploaded');
      const body = JSON.parse(text);
      db.writes++;
      if (request.method() === 'POST') {
        db.row = { data: body.data, version: body.version };
        return route.fulfill({ status: 201, headers: cors });
      }
      if (searchParams.get('version') !== `eq.${db.row.version}`) return reply([]);
      db.row = { data: body.data, version: body.version };
      return reply([{ version: body.version }]);
    }
    check(false, `unexpected sync request ${request.method()} ${pathname}`);
    await route.abort();
  });
}

/** my_ai_usage for the signed-in account (Free or its tier) or for the guest account. */
function aiUsage(db, guest) {
  const used = guest ? (db.guestUsed ??= { checkin: 0, quests: 0, rules: 0 }) : (db.aiUsed ??= { checkin: 0, quests: 0, rules: 0 });
  return { tier: guest ? 'guest' : (db.membership?.tier ?? 'free'), deviceWaiting: false, enabled: true, sitePaused: false, blocked: false, model: 'luna',
    costCapReached: false, chars: 3000, limits: guest ? { checkin: 1, quests: 1, rules: 3 } : { checkin: 2, quests: 1, rules: 10 }, used: { ...used },
    nextFree: { checkin: null, quests: null, rules: null } };
}

/** The memberships migration's three player functions, enough for the Settings section (one code works). */
function membershipRpc(db, fn, body) {
  const m = (db.membership ??= { tier: 'free', endsAt: null, maxDevices: null, devices: [], nextId: 1 });
  const describe = () => {
    const lim = m.tier === 'free' ? null : m.maxDevices;
    const devices = m.devices.map((d, i) => ({
      id: d.id, label: d.label, firstSeen: d.at, lastSeen: d.at, thisDevice: d.device === body.device, active: lim === null || i < lim,
    }));
    const here = devices.find((d) => d.thisDevice);
    return { tier: m.tier, source: m.tier === 'free' ? null : 'redeem', endsAt: m.endsAt, maxDevices: lim, deviceActive: !here || here.active, nextUnbindAt: null, devices };
  };
  if (fn.startsWith('admin_')) return adminRpc(db, fn, body, describe);
  if (fn === 'my_ai_usage') return aiUsage(db, false);
  if (fn === 'my_membership') {
    check(/^[0-9a-f]{32}$/.test(body.device ?? ''), 'the app sent no device ID');
    if (!m.devices.some((d) => d.device === body.device)) m.devices.push({ id: m.nextId++, device: body.device, label: body.label, at: new Date().toISOString() });
    return describe();
  }
  if (fn === 'redeem_license_key') {
    if (body.code !== 'EARTH-BETA-2345-6789') return { ok: false, error: 'invalid' };
    Object.assign(m, { tier: 'beta', maxDevices: 1, endsAt: new Date(Date.now() + 90 * 86_400_000).toISOString() });
    return { ok: true, membership: describe() };
  }
  if (fn === 'remove_my_device') {
    m.devices = m.devices.filter((d) => d.id !== body.device_id);
    return { ok: true, membership: describe() };
  }
  check(false, `unexpected database function ${fn}`);
  return null;
}

/** The admin console's functions, over the same pretend account as membershipRpc. */
function adminRpc(db, fn, body, describe) {
  check(Boolean(db.admin), `${fn} was called by an account that is not an admin`);
  const m = db.membership;
  const a = (db.adminState ??= { ents: [], keys: [], audit: [], note: null, nextId: 1 });
  const log = (action, details) => a.audit.unshift({ at: new Date().toISOString(), action, admin: 'smoke@example.com', target: 'smoke@example.com', targetPlayerNo: 1, details });
  const rank = { beta: 1, pro: 2, developer: 3 };
  const settle = () => {
    const best = a.ents.filter((e) => e.status === 'active').sort((x, y) => rank[y.tier] - rank[x.tier])[0];
    Object.assign(m, best ? { tier: best.tier, maxDevices: best.max_devices, endsAt: best.ends_at } : { tier: 'free', maxDevices: null, endsAt: null });
  };
  switch (fn) {
    case 'admin_list_users': {
      const d = describe();
      const ent = a.ents.find((e) => e.status === 'active' && e.tier === d.tier);
      return [{ userId: '00000000-0000-0000-0000-00000000000a', email: 'smoke@example.com', playerNo: 1, note: a.note, createdAt: '2026-12-30T09:00:00Z',
        lastSignInAt: new Date().toISOString(), confirmed: true, tier: d.tier, entitlementId: ent?.id ?? null, source: d.source, endsAt: d.endsAt,
        maxDevices: d.maxDevices, devices: d.devices.length, failedRedeems24h: 0, aiCostMonth: 0.0123, aiRequests7d: 4, aiBlocked: Boolean(a.aiBlocked) }];
    }
    case 'admin_user_detail':
      return { membership: describe(), entitlements: a.ents, redemptions: [], unbinds: [] };
    case 'admin_grant': {
      const ends_at = body.days ? new Date(Date.now() + body.days * 86_400_000).toISOString() : null;
      a.ents.unshift({ id: a.nextId++, tier: body.tier, source: 'admin', starts_at: new Date().toISOString(), ends_at, status: 'active', max_devices: body.max_devices, note: body.note, created_at: new Date().toISOString() });
      settle();
      log('grant', { tier: body.tier, days: body.days });
      return a.nextId - 1;
    }
    case 'admin_update_entitlement': {
      const e = a.ents.find((x) => x.id === body.entitlement_id);
      if (body.new_status) e.status = body.new_status;
      if (body.new_ends_at) e.ends_at = body.new_ends_at;
      if (body.clear_end) e.ends_at = null;
      if (body.new_tier) e.tier = body.new_tier;
      if (body.new_max_devices) e.max_devices = body.new_max_devices;
      settle();
      log('update_entitlement', { entitlement: e.id });
      return null;
    }
    case 'admin_create_license_keys': {
      const pick = () => Array.from({ length: 4 }, () => '23456789ABCDEFGHJKMNPQRSTUVWXYZ'[Math.floor(Math.random() * 31)]).join('');
      const codes = Array.from({ length: body.how_many }, () => `EARTH-${pick()}-${pick()}-${pick()}`);
      for (const c of codes) a.keys.unshift({ id: a.nextId++, hint: c.slice(-4), tier: body.tier, days: body.days, maxDevices: body.max_devices, maxUses: body.max_uses,
        uses: 0, expiresAt: body.expires_at, revoked: false, note: body.note, createdAt: new Date().toISOString(), redeemedBy: [] });
      log('create_license_keys', { count: body.how_many, tier: body.tier });
      return codes;
    }
    case 'admin_list_license_keys':
      return a.keys;
    case 'admin_revoke_license_key':
      a.keys.find((k) => k.id === body.key_id).revoked = true;
      log('revoke_license_key', { key: body.key_id });
      return null;
    case 'admin_set_note':
      a.note = body.note;
      log('set_note', { note: body.note });
      return null;
    case 'admin_audit_log_recent':
      return a.audit;
    case 'admin_ai_overview':
      return { today: 0.42, month: 3.1, requestsToday: 12, notifyAt: 5, stopAt: 10, sitePaused: false, enabled: true,
        guests: { accounts: 3, month: 0.0021, requests: 5 },
        topUsers: [{ email: 'smoke@example.com', playerNo: 1, cost: 0.0123, requests: 4 }],
        alerts: [{ kind: 'burst', email: 'smoke@example.com', text: '25 hosted AI requests in the last hour' }],
        emailed: [{ text: '25 hosted AI requests in the last hour', at: new Date().toISOString() }] };
    case 'admin_ai_settings':
      return (a.aiConfig ??= {
        enabled: true,
        models: { luna: { id: 'gpt-6-luna', input: 0.1, output: 0.5, reasoning: 'none' }, terra: { id: 'gpt-6.1-terra', input: 1, output: 5, reasoning: 'none' } },
        tiers: Object.fromEntries(['guest', 'free', 'beta', 'pro', 'developer'].map((t) => [t, { checkin: 2, quests: 1, rules: 10, chars: 3000, interval: 10, concurrent: 1, monthlyCost: 0.05, maxOutput: 1000, model: 'luna' }])),
        promptOverhead: 12000, ipPerDay: 30, dailyNotifyUsd: 5, dailyStopUsd: 10,
      });
    case 'admin_set_ai_settings':
      a.aiConfig = body.config;
      log('set_ai_settings', {});
      return null;
    case 'admin_set_ai_blocked':
      a.aiBlocked = body.blocked;
      log(body.blocked ? 'block_ai' : 'unblock_ai', { reason: body.reason });
      return null;
    case 'admin_restart_player_numbers':
      log('restart_player_numbers', { numbered: 1 });
      return 1;
    default:
      check(false, `unexpected admin function ${fn}`);
      return null;
  }
}

async function newPage(browser, { save, viewport, db, tutorial = false }) {
  const context = await browser.newContext({ viewport });
  // The first-run tutorial is tested on its own; elsewhere this device has already seen it.
  if (!tutorial) {
    await context.addInitScript(() => {
      try {
        localStorage.setItem('earth-online/tutorial', 'seen');
      } catch {
        // about:blank and similar pages have no storage
      }
    });
  }
  await mockOtherAis(context);
  if (db) await mockCloud(context, db);
  // Requests to OpenAI never leave the machine.
  await context.route('https://api.openai.com/**', async (route) => {
    const body = route.request().postDataJSON?.() ?? {};
    const name = body?.response_format?.json_schema?.name;
    const payload = name === 'quest_suggestions' ? MOCK_QUESTS : MOCK_ANALYSIS;
    await route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(payload) } }] } });
  });
  if (save) {
    await context.addInitScript(
      ([key, value]) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, value);
      },
      [STORAGE_KEY, JSON.stringify(save)],
    );
  }
  const page = await context.newPage();
  page.on('console', (m) => {
    // The browser logs every refused request; the email-limit and AI-allowance steps refuse one on purpose.
    if (m.type() !== 'error' || ((db?.emailLimit || db?.aiLimitExpected) && m.text().includes('status of 429'))) return;
    check(false, `console error: ${m.text()}`);
  });
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  return page;
}

let shotIndex = 0;
async function shot(page, name, settleMs = 450) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(settleMs); // let fades and modal animations finish
  await page.screenshot({ path: join(SHOTS, `${pad(++shotIndex)}-${name}.png`) });
}

async function noSideScroll(page, where) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 1, `${where} scrolls sideways by ${overflow}px`);
}

async function tab(page, label) {
  await page.locator('nav.nav button', { hasText: label }).click();
  // Tabs follow the address bar, which updates a moment after the click.
  await page.locator('nav.nav button[aria-current=page]', { hasText: label }).waitFor({ timeout: 3000 });
}

async function attributeValues(page) {
  await page.locator('.stat-btn').first().waitFor({ timeout: 5000 });
  const values = await page.locator('.stat-btn .stat-value').allTextContents();
  return values.map(Number);
}

const START = '[data-screen=start]';
const CONTINUE = '[data-action=continue]';
const RETURN = '[data-action=return]';

async function enterGame(page) {
  await page.locator(START).waitFor({ timeout: 5000 });
  await page.keyboard.press('Enter');
  await page.locator('.app:not([inert]) nav.nav').waitFor({ timeout: 5000 });
  await page.locator(START).waitFor({ state: 'detached', timeout: 5000 });
}

// ---------- scenarios ----------

async function freshStart(browser, url) {
  begin('fresh start: Enter key starts the game');
  const page = await newPage(browser, { viewport: { width: 1280, height: 800 }, tutorial: true });
  await page.goto(url);
  await page.locator(START).waitFor();
  check((await page.locator('.orbit').count()) === 1, 'a new game should open with the Orbit skin');
  check((await page.locator('.orbit-meta').textContent())?.includes(`Ver ${VERSION} Beta`), `the Orbit start screen should show Ver ${VERSION} Beta`);
  const webgl = (await page.locator('canvas.orbit-earth').count()) === 1;
  console.log(`  (3D Earth: ${webgl ? 'WebGL' : 'flat fallback, no WebGL in this browser'})`);
  await shot(page, 'orbit-intro', 1300);
  // No click first: Enter must work without the page ever being focused by the mouse.
  await page.keyboard.press('Enter');
  await shot(page, 'orbit-dive', 620);
  await page.locator('nav.nav').waitFor({ timeout: 4000 }).catch(() => check(false, 'Enter did not open the game'));
  await page.locator(START).waitFor({ state: 'detached', timeout: 4000 }).catch(() => check(false, 'start screen stayed up'));

  begin('fresh start: the tutorial shows once, step by step');
  const tutorial = page.locator('dialog.modal[open]:has(.tutorial)');
  await tutorial.waitFor({ timeout: 4000 }).catch(() => check(false, 'no tutorial for a new player'));
  await shot(page, 'tutorial-welcome');
  for (let i = 0; i < 4; i++) await tutorial.getByRole('button', { name: 'Next' }).click();
  const gmStep = await tutorial.textContent();
  check(gmStep.includes('Your Game Master') && gmStep.includes('no key or setup') && !gmStep.includes('No key?'), 'the tutorial does not say Earth Online AI is ready without a key');
  await shot(page, 'tutorial-game-master');
  // With sync configured, the last step offers email sign-in.
  if ((await tutorial.getByRole('button', { name: 'Next' }).count()) > 0) {
    await tutorial.getByRole('button', { name: 'Next' }).click();
    check((await tutorial.locator('input[type=email]').count()) === 1, 'the sign-in step has no email field');
    check((await tutorial.getByRole('link', { name: 'Terms of Use' }).count()) === 1, 'the sign-in step does not link the Terms');
    await shot(page, 'tutorial-sign-in');
  }
  check(await tutorial.getByRole('button', { name: 'Start my first check-in' }).isVisible(), 'the tutorial has no last step');
  await tutorial.getByRole('button', { name: 'Look around first' }).click();
  await tutorial.waitFor({ state: 'detached', timeout: 2000 }).catch(() => check(false, 'the tutorial did not close'));
  await page.reload();
  await enterGame(page);
  await page.waitForTimeout(400);
  check((await tutorial.count()) === 0, 'the tutorial came back after it was finished');
  await tab(page, 'Settings');
  await page.getByRole('button', { name: 'Show the tutorial' }).click();
  await tutorial.waitFor({ timeout: 2000 }).catch(() => check(false, 'Settings cannot show the tutorial again'));
  await page.keyboard.press('Escape');
  await tutorial.waitFor({ state: 'detached', timeout: 2000 }).catch(() => check(false, 'Esc does not close the tutorial'));

  begin('fresh start: Earth Online AI is the default and works for a signed-out player as a guest');
  check((await page.getByRole('radio', { name: /^Earth Online AI/ }).getAttribute('aria-checked')) === 'true', 'a new game does not start on Earth Online AI');
  check(await page.locator('[data-earth-ai=guest]').isVisible(), 'Settings does not explain the guest allowance');
  await tab(page, 'Check-in');
  await page.locator('textarea').fill('Mon: read.');
  check(await page.getByRole('button', { name: 'Send to Game Master' }).isEnabled(), 'a signed-out player cannot send to Earth Online AI');
  check((await page.locator('[data-char-count]').textContent())?.includes('/ 3,000 characters'), 'a guest does not see the note limit');
  check(!(await page.evaluate(() => localStorage.getItem('earth-online/guest'))), 'a guest account was made before the player asked the Game Master');
  await page.locator('textarea').fill('');
  await tab(page, 'Character');
  check((await page.locator('h1').first().textContent())?.includes('Player One'), 'character name missing');
  check((await attributeValues(page)).join() === '10,10,10,10,10,10', 'a new character should start at 10 everywhere');
  check((await page.locator('.radar .radar-dot').count()) === 6, 'the Character page has no six-stat radar');
  await page.locator('.radar-stat .radar-hit').first().hover();
  check((await page.locator('.radar-caption').textContent())?.includes('Intelligence'), 'hovering a radar corner does not name the stat');
  const pop = page.locator('.radar-pop');
  await pop.waitFor({ timeout: 1000 }).catch(() => check(false, 'hovering a radar corner on a wide screen raises no card'));
  check((await pop.getAttribute('class'))?.includes('right on'), 'the top corner\'s card should come in on the right');
  check((await pop.textContent())?.includes('Learning'), 'the radar card does not say what the stat is for');
  await shot(page, 'radar-card', 800);
  await page.locator('.radar-stat .radar-hit').nth(4).hover();
  check((await pop.getAttribute('class'))?.includes('left on') && (await pop.textContent())?.includes('Social'), 'the card did not move to the hovered left-hand corner');
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  check((await pop.getAttribute('class'))?.includes('off'), 'the radar card stays up after the pointer leaves');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.radar-stat').first().focus();
  check(!(await pop.isVisible()), 'the radar card shows on a phone, where it has no room beside the chart');
  check((await page.locator('.radar-caption').textContent())?.includes('Learning'), 'on a phone the caption should explain the stat');
  await page.locator('.radar-stat').first().blur();
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot(page, 'character-fresh');

  begin('fresh start: Continue button after the intro');
  await page.reload();
  await page.locator(`${START}.ready`).waitFor({ timeout: 7000 }).catch(() => check(false, 'intro never finished'));
  await shot(page, 'orbit-ready', 700);
  await page.locator(CONTINUE).click();
  await page.locator('nav.nav').waitFor({ timeout: 4000 }).catch(() => check(false, 'Continue did not open the game'));
  await page.locator(START).waitFor({ state: 'detached', timeout: 4000 }).catch(() => check(false, 'start screen stayed up'));

  begin('fresh start: a tap skips the intro without entering');
  await page.reload();
  await page.locator(START).waitFor();
  await page.mouse.click(640, 400);
  await page.locator(`${START}.ready`).waitFor({ timeout: 1500 }).catch(() => check(false, 'a tap did not skip the intro'));
  check((await page.locator('.app:not([inert])').count()) === 0, 'a tap on the intro should not start the game');
  // While the title is up, the app gets built underneath (inert) so Continue has no heavy work left.
  await page.locator('.app[inert]').waitFor({ state: 'attached', timeout: 3000 }).catch(() => check(false, 'the app was not built under the title screen'));
  check(await page.evaluate(() => document.activeElement?.closest('.app') == null), 'focus went into the hidden app');
  await page.context().close();

  begin('fresh start: Orbit skin on a phone');
  const phone = await newPage(browser, { viewport: { width: 390, height: 844 } });
  await phone.goto(url);
  await phone.locator(`${START}.ready`).waitFor({ timeout: 7000 });
  await noSideScroll(phone, 'orbit start screen');
  await shot(phone, 'orbit-ready-phone', 700);
  await phone.context().close();
}

async function fullTour(browser, url, viewport, label, skin) {
  const page = await newPage(browser, { save: seededSave(skin), viewport });
  begin(`${label}: load a saved game`);
  await page.goto(url);
  if (skin === 'classic') {
    await page.locator('.splash[data-screen=start]').waitFor();
    check((await page.locator('.splash-ver').textContent()) === `Ver ${VERSION} Beta`, `the Classic start screen should show Ver ${VERSION} Beta`);
  }
  await enterGame(page);

  begin(`${label}: character page`);
  const before = await attributeValues(page);
  const radarBefore = await page.locator('.radar-area').getAttribute('points');
  check(before.length === 6, 'expected six attribute cards');
  check(before[1] >= 13, `Strength should include both seeded check-ins (got ${before[1]})`);
  await noSideScroll(page, 'character page');
  await shot(page, `${label}-character`);

  begin(`${label}: stat detail and level guide`);
  await page.locator('.stat-btn').nth(1).click();
  await page.locator('dialog[open]').waitFor();
  check(await page.locator('dialog[open]').getByText('How it moves').isVisible(), 'stat detail has no rules section');
  await shot(page, `${label}-stat-detail`);
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await page.locator('button.link').click();
  await page.locator('dialog[open]').waitFor();
  check((await page.locator('dialog[open] tbody tr').count()) >= 20, 'level guide should list at least 20 levels');
  check((await page.locator('dialog[open] tr.current').count()) === 1, 'level guide should mark the current level');
  await shot(page, `${label}-level-guide`);
  await page.locator('dialog[open] button[aria-label="Close"]').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });

  begin(`${label}: history matches attributes`);
  await tab(page, 'History');
  await page.locator('.viz svg').waitFor();
  const paths = await page.locator('.viz path.series').evaluateAll((els) => els.map((el) => el.getAttribute('d')));
  const flat = paths.filter((d) => new Set((d.match(/,[\d.]+/g) ?? []).map(String)).size === 1).length;
  check(paths.length === 6, 'chart should draw six lines');
  check(flat < 6, 'every line in the chart is flat');
  await shot(page, `${label}-history-chart`);
  await page.getByRole('button', { name: 'Show table' }).click();
  const latest = await page.locator('.table-wrap tbody tr').first().locator('td').allTextContents();
  const charted = latest.slice(1).map((t) => parseInt(t, 10));
  check(charted.join() === before.join(), `chart ends at ${charted.join()} but attributes are ${before.join()}`);
  const rows = await page.locator('.table-wrap tbody tr').count();
  check(rows >= 4, `history should cover the start plus three weeks (got ${rows} rows)`);
  await noSideScroll(page, 'history page');
  await shot(page, `${label}-history-table`);

  begin(`${label}: quests from the Game Master`);
  await tab(page, 'Quests');
  await page.getByRole('button', { name: 'Suggest quests for me' }).click();
  const suggestion = page.locator('li.suggestion', { hasText: 'Invite Sam for a walk' });
  await suggestion.waitFor({ timeout: 5000 }).catch(() => check(false, 'no suggestions appeared'));
  await shot(page, `${label}-quests`);
  await suggestion.getByRole('button', { name: 'Accept' }).click();
  check((await page.locator('li.task', { hasText: 'Invite Sam for a walk' }).count()) === 1, 'accepted quest is not in the task list');
  await page.locator('li.task', { hasText: 'Invite Sam for a walk' }).locator('input[type=checkbox]').check();
  await noSideScroll(page, 'quests page');

  begin(`${label}: weekly check-in with the Game Master`);
  await tab(page, 'Check-in');
  await page.locator('textarea').fill('Mon: gym\nThu: gym\nSat: stayed home');
  await page.getByRole('button', { name: 'Send to Game Master' }).click();
  await page.getByText('A sturdy week, adventurer.').waitFor({ timeout: 5000 }).catch(() => check(false, 'no Game Master summary'));
  check((await page.getByText('Not a real stat').count()) === 0, 'an unknown stat from the model reached the screen');
  await page.getByRole('button', { name: 'Yes', exact: true }).click();
  await noSideScroll(page, 'check-in review');
  await shot(page, `${label}-checkin-review`);
  await page.getByRole('button', { name: 'Apply to character' }).click();
  await page.getByText('Week recorded!').waitFor({ timeout: 3000 }).catch(() => check(false, 'check-in was not applied'));
  await page.locator('.toast', { hasText: 'Warmed Up' }).waitFor({ timeout: 3000 }).catch(() => check(false, 'no notice for the unlocked achievement'));
  await page.getByRole('button', { name: 'View character' }).click();
  const after = await attributeValues(page);
  check((await page.locator('.radar-area').getAttribute('points')) !== radarBefore, 'the radar did not change after a check-in');
  // +2 STR from the check-in, +1 SOC from the answer, +2 SOC from the accepted quest. Achievements may add more.
  check(after[1] >= before[1] + 2, `Strength should rise by at least 2 (was ${before[1]}, now ${after[1]})`);
  check(after[4] >= before[4] + 3, `Social should rise by at least 3 (was ${before[4]}, now ${after[4]})`);
  await shot(page, `${label}-character-after`);

  begin(`${label}: changing the week start keeps history`);
  await tab(page, 'Settings');
  await page.locator('select').first().selectOption('0');
  await noSideScroll(page, 'settings page');
  await tab(page, 'History');
  await page.getByRole('button', { name: 'Show table' }).click();
  const moved = (await page.locator('.table-wrap tbody tr').first().locator('td').allTextContents()).slice(1).map((t) => parseInt(t, 10));
  check(moved.join() === after.join(), `after changing week start the chart ends at ${moved.join()}, attributes are ${after.join()}`);
  check((await page.locator('details.card').count()) === 3, 'expected three check-ins in history');

  begin(`${label}: rules page`);
  await tab(page, 'Rules');
  await page.locator('.rule').first().waitFor({ timeout: 5000 });
  check((await page.locator('.rule').count()) >= 17, 'rule book is missing rules');
  await noSideScroll(page, 'rules page');
  await shot(page, `${label}-rules`);

  begin(`${label}: reload keeps the save`);
  await page.reload();
  await enterGame(page);
  await tab(page, 'Character');
  check((await attributeValues(page)).join() === after.join(), 'stats changed across a reload');
  const stored = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
  check(stored?.includes('"seed":2'), 'save was not written back with the current seed');

  begin(`${label}: switch skin in settings`);
  const other = skin === 'orbit' ? 'classic' : 'orbit';
  const otherRoot = other === 'orbit' ? '.orbit' : '.splash';
  await tab(page, 'Settings');
  await page.getByRole('radio', { name: new RegExp(`^${other}`, 'i') }).click();
  await shot(page, `${label}-settings`);
  await page.getByRole('button', { name: 'Preview start screen' }).click();
  await page.locator(`${otherRoot}${START}`).waitFor({ timeout: 3000 }).catch(() => check(false, `preview did not show the ${other} skin`));
  await enterGame(page);
  await tab(page, 'Settings');
  await page.getByRole('radio', { name: new RegExp(`^${skin}`, 'i') }).click();

  begin(`${label}: quit and come back (${skin} skin)`);
  await page.getByRole('button', { name: 'Quit', exact: true }).click();
  const quit = page.locator(`${skin === 'orbit' ? '.orbit' : '.splash'}[data-screen=quit]`);
  await quit.waitFor({ timeout: 3000 }).catch(() => check(false, `goodbye screen is not the ${skin} skin`));
  if (skin === 'orbit') {
    // The game page stays on top, then shrinks away into the planet.
    await shot(page, `${label}-quit-zoom`, 550);
    await page.locator('.page.away').waitFor({ state: 'detached', timeout: 4000 }).catch(() => check(false, 'the game page never left the goodbye screen'));
  }
  await page.getByText('Thank you for playing').waitFor();
  check(await page.locator(RETURN).isDisabled(), 'goodbye should play before the way back appears');
  await shot(page, `${label}-quit-early`, 2500);
  const shown = Date.now();
  await page.waitForFunction((sel) => !document.querySelector(sel)?.disabled, RETURN, { timeout: 14000 });
  check(Date.now() - shown > 3500, 'goodbye ended too quickly');
  await noSideScroll(page, 'goodbye screen');
  await shot(page, `${label}-quit-end`, 900);
  await page.locator(RETURN).click();
  await page.locator(CONTINUE).waitFor({ timeout: 3000 }).catch(() => check(false, 'no start screen after coming back'));
  await page.context().close();
}

async function tutorialOnPhone(browser, url) {
  begin('tutorial: fits a phone, skips, and stays away for old players');
  const page = await newPage(browser, { viewport: { width: 390, height: 844 }, tutorial: true });
  await page.goto(url);
  await enterGame(page);
  const tutorial = page.locator('dialog.modal[open]:has(.tutorial)');
  await tutorial.waitFor({ timeout: 4000 }).catch(() => check(false, 'no tutorial on a phone'));
  await tutorial.getByRole('button', { name: 'Next' }).click();
  await noSideScroll(page, 'tutorial');
  await shot(page, 'tutorial-stats-phone');
  await tutorial.getByRole('button', { name: 'Back' }).click();
  await tutorial.getByRole('button', { name: 'Skip' }).click();
  await tutorial.waitFor({ state: 'detached', timeout: 2000 }).catch(() => check(false, 'Skip did not close the tutorial'));
  await page.context().close();

  const veteran = await newPage(browser, { save: seededSave('classic'), viewport: { width: 390, height: 844 }, tutorial: true });
  await veteran.goto(url);
  await enterGame(veteran);
  await veteran.waitForTimeout(400);
  check((await veteran.locator('dialog.modal[open]:has(.tutorial)').count()) === 0, 'a player with history got the tutorial');
  await veteran.context().close();
}

async function legalPages(browser, url) {
  const page = await newPage(browser, { viewport: { width: 390, height: 844 } });
  await page.goto(url);
  await enterGame(page);

  begin('legal: Settings links to the Terms and the Privacy Policy, and both open');
  await tab(page, 'Settings');
  for (const [name, heading] of [['Terms of Use', 'Terms of Use'], ['Privacy Policy', 'Privacy Policy']]) {
    const link = page.locator('.legal-links a', { hasText: name });
    check((await link.count()) === 1, `no "${name}" link in Settings`);
    const href = await link.getAttribute('href');
    const legal = await page.context().newPage();
    const response = await legal.goto(new URL(href, url).href);
    check(response?.ok(), `${name} page did not load`);
    check((await legal.locator('h1').textContent()) === heading, `${name} page has the wrong heading`);
    await noSideScroll(legal, name);
    await shot(legal, `legal-${name.split(' ')[0].toLowerCase()}`);
    await legal.close();
  }
  const feedback = page.locator('.legal-links a', { hasText: 'Send feedback' });
  check((await feedback.getAttribute('href'))?.startsWith('mailto:support@earthlog.online'), 'Settings has no feedback link to support');
  const version = page.locator('.legal-links .app-version');
  check((await version.textContent())?.includes(`Ver ${VERSION} Beta`), `Settings should show Ver ${VERSION} Beta`);
  const anchor = `v${VERSION.replace(/\./g, '-')}`;
  check((await version.getAttribute('href')) === `./changelog.html#${anchor}`, "the Settings version should link to this version on the What's new page");
  const [notes] = await Promise.all([page.context().waitForEvent('page'), version.click()]);
  await notes.waitForLoadState();
  await notes.locator(`h2#${anchor}`).waitFor({ timeout: 3000 }).catch(() => check(false, "the What's new page has no section for this version"));
  check((await notes.locator('article li').count()) > 5, "the What's new page lists no changes");
  check(!(await notes.locator('article').textContent()).includes('Unreleased'), "the What's new page shows unreleased changes");
  await shot(notes, 'whats-new');
  await notes.close();
  check((await page.locator('.topbar .stage-tag').textContent()) === 'Beta', 'the top bar should carry a Beta tag');
  await page.context().close();
}

async function aiServices(browser, url) {
  const page = await newPage(browser, { save: seededSave('classic'), viewport: { width: 390, height: 844 } });
  await page.goto(url);
  await enterGame(page);
  const panel = page.locator('section', { hasText: 'Game Master AI' });

  begin('AI services: an old save stays on ChatGPT with its key');
  await tab(page, 'Settings');
  check((await panel.getByRole('radio', { name: /^ChatGPT/ }).getAttribute('aria-checked')) === 'true', 'ChatGPT is not the default');
  check(await panel.getByText('● Connected').isVisible(), 'the OpenAI key of an older save was lost');

  for (const [name, key] of [['Gemini', 'gemini-smoke'], ['Claude', 'claude-smoke']]) {
    begin(`AI services: connect ${name} and check in`);
    await tab(page, 'Settings');
    await panel.getByRole('radio', { name: new RegExp(`^${name}`) }).click();
    check(await panel.getByText('○ Not connected').isVisible(), `${name} should start without a key`);
    await tab(page, 'Check-in');
    check(await page.getByText(`${name} isn't connected yet.`).isVisible(), `no hint that ${name} needs a key`);
    await tab(page, 'Settings');
    await panel.locator('input[type=password]').fill(key);
    await panel.getByRole('button', { name: 'Connect', exact: true }).click();
    await panel.getByText('1 models available').waitFor({ timeout: 3000 }).catch(() => check(false, `${name} did not connect`));
    await noSideScroll(page, `settings with ${name}`);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, `ai-${name.toLowerCase()}`);
    await tab(page, 'Quests');
    const suggest = page.getByRole('button', { name: /^Suggest/ });
    if (name === 'Gemini') {
      check((await page.locator('[data-own-key-note]').textContent()).includes('1 of 1 quest suggestion left'), 'no own-key allowance shown on Quests');
      await suggest.click();
      await page.locator('li.suggestion').first().waitFor({ timeout: 3000 }).catch(() => check(false, `no quests from ${name}`));
    } else {
      // Free allows 1 quest suggestion a week with an own key, whichever service: Gemini used it.
      check(await suggest.isDisabled(), 'a Free player got a second own-key quest suggestion in a week');
      check(await page.getByText(/used all 1 quest suggestion with your own key in the last 7 days on Free/).isVisible(), 'the own-key quest limit is not explained');
    }
    await tab(page, 'Check-in');
    await page.locator('textarea').fill('Mon: gym');
    await page.getByRole('button', { name: 'Send to Game Master' }).click();
    await page.getByText('A sturdy week, adventurer.').waitFor({ timeout: 3000 }).catch(() => check(false, `no summary from ${name}`));
    await page.getByRole('button', { name: '← Back' }).click();
  }

  begin('AI services: a Free player\'s own key stops at 2 check-ins a week, and Settings lists the tiers');
  await page.locator('textarea').fill('Tue: read');
  check(await page.getByRole('button', { name: 'Send to Game Master' }).isDisabled(), 'a Free player got a third own-key check-in in a week');
  check(await page.getByText(/used all 2 check-ins with your own key in the last 7 days on Free\..*Pro has no limit/).isVisible(), 'the own-key check-in limit is not explained');
  check(await page.getByRole('button', { name: 'Score it myself' }).isEnabled(), 'scoring by hand should stay open');
  await shot(page, 'own-key-limit');
  await page.getByRole('button', { name: 'See the tiers' }).click();
  const tiers = page.locator('[data-tier-table]');
  await tiers.waitFor({ timeout: 2000 }).catch(() => check(false, 'Settings has no tier table'));
  await page.waitForTimeout(300);
  const top = await tiers.evaluate((el) => el.getBoundingClientRect().top);
  check(top > -5 && top < 400, `"See the tiers" did not scroll to the table (top ${Math.round(top)})`);
  const yours = tiers.locator('.pass[aria-current=true]');
  check((await yours.locator('.pass-title strong').textContent()) === 'Free', 'the tiers do not mark Free as your pass');
  check(await yours.isVisible(), 'your pass is not shown first on a phone');
  check((await tiers.locator('.pass:visible').count()) === 1, 'a phone should show one pass at a time');
  check((await yours.textContent()).includes('Your own API key'), 'the pass has no own-key section');
  await tiers.scrollIntoViewIfNeeded();
  await shot(page, 'tier-table');
  await noSideScroll(page, 'tier table');
  await tiers.getByRole('tab', { name: /Pro/ }).click();
  const pro = tiers.locator('.pass[data-pass=pro]');
  check(await pro.isVisible() && (await pro.textContent()).includes('No limit'), 'the Pro tab does not show Pro with no own-key limit');
  await shot(page, 'tier-table-pro');
  await page.setViewportSize({ width: 1280, height: 900 });
  await tiers.scrollIntoViewIfNeeded();
  check((await tiers.locator('.pass:visible').count()) === 4, 'a wide screen should show all four passes');
  check(!(await tiers.getByRole('tab', { name: /Pro/ }).isVisible()), 'the tabs should hide on a wide screen');
  await shot(page, 'tier-table-wide');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'tier-table-wide-dark');
  await page.setViewportSize({ width: 390, height: 844 });
  await tiers.scrollIntoViewIfNeeded();
  await shot(page, 'tier-table-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.context().close();
}

async function chinese(browser, url) {
  begin('Chinese: switching the language translates the game and marks the page zh-CN');
  const page = await newPage(browser, { save: seededSave('classic'), viewport: { width: 390, height: 844 } });
  await page.goto(url);
  await enterGame(page);
  await tab(page, 'Settings');
  await page.locator('[data-language-picker]').selectOption('zh');
  await page.waitForTimeout(200);
  check((await page.evaluate(() => document.documentElement.lang)) === 'zh-CN', 'the page is not marked zh-CN');
  const nav = await page.locator('nav').first().textContent();
  for (const word of ['角色', '打卡', '任务', '历史', '规则', '设置']) check(nav.includes(word), `the navigation has no ${word}`);
  check(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).settings.language === 'zh', 'the language was not saved');
  for (const [name, label] of [['character', '角色'], ['checkin', '打卡'], ['quests', '任务'], ['history', '历史'], ['rules', '规则'], ['settings', '设置']]) {
    await page.locator('nav button', { hasText: label }).first().click();
    await page.waitForTimeout(250);
    await noSideScroll(page, `Chinese ${name}`);
    await shot(page, `zh-${name}`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('nav button', { hasText: '角色' }).first().click();
  await shot(page, 'zh-character-wide');
  await page.reload();
  await page.locator('[data-action=continue]').waitFor({ timeout: 8000 }).catch(() => {});
  check((await page.locator('[data-screen=start]').textContent())?.includes('继续'), 'the start screen is not in Chinese after a reload');
  await shot(page, 'zh-start');
  await page.context().close();
}

async function adminConsole(browser, url) {
  const adminUrl = new URL('admin/', url).href;
  const signIn = async (page) => {
    await page.goto(url);
    await enterGame(page);
    await tab(page, 'Settings');
    await page.getByLabel('Email', { exact: true }).fill('smoke@example.com');
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await page.getByLabel('Code', { exact: true }).fill('12345678');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.locator('[data-sync=synced]').waitFor({ timeout: 6000 }).catch(() => check(false, 'never reached "Synced"'));
  };

  begin('admin: asks to sign in first, and turns away players');
  const visitor = await newPage(browser, { viewport: { width: 1280, height: 800 }, db: { row: null, writes: 0 } });
  await visitor.goto(adminUrl);
  await visitor.locator('[data-admin-state=signed-out]').waitFor({ timeout: 5000 }).catch(() => check(false, 'the console does not ask a signed-out visitor to sign in'));
  check((await visitor.getByText('Players', { exact: true }).count()) === 0, 'a signed-out visitor sees the console');
  await signIn(visitor);
  await visitor.goto(adminUrl);
  await visitor.locator('[data-admin-state=not-admin]').waitFor({ timeout: 5000 }).catch(() => check(false, 'the console does not turn away a player who is not an admin'));
  await visitor.context().close();

  begin('admin: players, granting a tier, and a note');
  const db = { row: null, writes: 0, admin: true, profile: { player_no: 1, created_at: '2026-12-30T09:00:00Z' } };
  const page = await newPage(browser, { viewport: { width: 1280, height: 800 }, db });
  await signIn(page);
  await page.goto(adminUrl);
  const row = page.locator('[data-admin-tab=players] tr[data-user="smoke@example.com"]');
  await row.waitFor({ timeout: 5000 }).catch(() => check(false, 'the players list is empty'));
  check((await row.textContent()).includes('#0001') && (await row.textContent()).includes('Free'), 'the player row should show #0001 on Free');
  await shot(page, 'admin-players');
  await row.getByRole('button', { name: 'Manage' }).click();
  const panel = page.locator('[data-admin-panel="smoke@example.com"]');
  await panel.waitFor();
  await panel.getByLabel('Grant tier').selectOption('pro');
  await panel.getByLabel('Grant duration').selectOption({ label: '1 year' });
  await panel.getByRole('button', { name: 'Grant' }).click();
  await panel.locator('[data-entitlement]').first().waitFor({ timeout: 3000 }).catch(() => check(false, 'granting Pro added no entitlement'));
  await panel.getByLabel('Note', { exact: true }).fill('Kevin');
  await panel.getByRole('button', { name: 'Save note' }).click();
  await page.waitForTimeout(300);
  page.once('dialog', () => {}); // the block reason prompt (accepted by the page-wide handler)
  await panel.getByRole('button', { name: 'Block hosted AI' }).click();
  await panel.getByRole('button', { name: 'Unblock hosted AI' }).waitFor({ timeout: 3000 }).catch(() => check(false, 'blocking the hosted AI did nothing'));
  await shot(page, 'admin-player-panel');
  await page.keyboard.press('Escape');
  check((await row.textContent()).includes('blocked'), 'the players list does not show the AI block');
  check((await row.textContent()).includes('Pro') && (await row.textContent()).includes('Kevin'), 'the list does not show the new tier and note');

  begin('admin: Earth Online AI costs, warnings and settings');
  await page.getByRole('tab', { name: 'Earth Online AI' }).click();
  const aiTab = page.locator('[data-admin-tab=ai]');
  await aiTab.getByText('$0.42').waitFor({ timeout: 3000 }).catch(() => check(false, "the AI tab does not show today's cost"));
  check((await aiTab.locator('[data-ai-alerts]').textContent()).includes('25 hosted AI requests'), 'the AI tab does not show warnings');
  check((await aiTab.locator('[data-ai-alerts]').textContent()).includes('Emailed to admin@earthlog.online today: 1'), 'the AI tab does not say which warnings were emailed');
  check((await aiTab.locator('[data-ai-guests]').textContent()).includes('3 guest accounts'), 'the AI tab does not show guest use');
  await aiTab.getByLabel('Guest Check-ins / 7 days').fill('1');
  await aiTab.getByLabel('Free Check-ins / 7 days').fill('3');
  await aiTab.getByLabel('Pro at the cost cap').selectOption('luna');
  await aiTab.getByRole('button', { name: 'Save settings' }).click();
  await aiTab.getByText('Saved.').waitFor({ timeout: 3000 }).catch(() => check(false, 'saving the AI settings said nothing'));
  check(db.adminState.aiConfig.tiers.free.checkin === 3 && db.adminState.aiConfig.tiers.pro.fallback === 'luna' && db.adminState.aiConfig.tiers.guest.checkin === 1, 'the AI settings were not sent');
  await shot(page, 'admin-ai');

  begin('admin: making license keys');
  await page.getByRole('tab', { name: 'License keys' }).click();
  const keys = page.locator('[data-admin-tab=keys]');
  await keys.getByLabel('Lasts', { exact: true }).selectOption('custom');
  await keys.getByLabel('Lasts in days').fill('45');
  await keys.getByLabel('How many').fill('3');
  await keys.getByRole('button', { name: 'Make 3 codes' }).click();
  const fresh = keys.locator('[data-new-codes] pre');
  await fresh.waitFor({ timeout: 3000 }).catch(() => check(false, 'no new codes shown'));
  const codes = (await fresh.textContent()).trim().split('\n');
  check(codes.length === 3 && codes.every((c) => /^EARTH-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(c)), 'the new codes have the wrong shape');
  const [csv] = await Promise.all([page.waitForEvent('download', { timeout: 3000 }).catch(() => null), keys.getByRole('button', { name: 'Download CSV' }).click()]);
  const text = csv ? readFileSync(await csv.path(), 'utf8') : '';
  check(text.startsWith('code,tier,days') && codes.every((c) => text.includes(c)), 'the CSV does not hold the codes');
  check((await keys.locator('tbody tr').count()) === 3, 'the keys table does not list the new codes');
  check((await keys.locator('tbody tr').first().textContent()).includes('45 days'), 'a custom length was not used');
  await shot(page, 'admin-keys');
  await keys.locator('tbody tr').first().getByRole('button', { name: 'Withdraw' }).click();
  await keys.locator('tbody tr.revoked').waitFor({ timeout: 3000 }).catch(() => check(false, 'withdrawing a code did not mark it'));

  begin('admin: audit log and the number restart');
  await page.getByRole('tab', { name: 'Audit log' }).click();
  const audit = page.locator('[data-admin-tab=audit]');
  await audit.locator('tbody tr').first().waitFor({ timeout: 3000 });
  const actions = await audit.locator('tbody td.mono').allTextContents();
  for (const a of ['grant', 'set_note', 'block_ai', 'set_ai_settings', 'create_license_keys', 'revoke_license_key']) check(actions.includes(a), `the audit log has no ${a}`);
  await page.getByRole('tab', { name: 'Tools' }).click();
  const restart = page.getByRole('button', { name: 'Restart numbers' });
  check(await restart.isDisabled(), 'restarting numbers should wait for RESTART to be typed');
  await page.getByLabel('Type RESTART').fill('RESTART');
  await restart.click();
  await page.getByText('Renumbered 1 account from #0001.').waitFor({ timeout: 3000 }).catch(() => check(false, 'the restart did not report'));

  begin('admin: fits a phone');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: 'Players' }).click();
  await row.waitFor();
  await noSideScroll(page, 'admin console');
  await page.context().close();
}

async function guestAi(browser, url) {
  begin('Earth Online AI as a guest: no sign-in, a small allowance, nothing synced');
  const db = { row: null, writes: 0 };
  const page = await newPage(browser, { viewport: { width: 390, height: 844 }, db });
  await page.goto(url);
  await enterGame(page);
  await tab(page, 'Check-in');
  await page.locator('textarea').fill('Mon: gym. Tue: read.');
  await page.getByRole('button', { name: 'Send to Game Master' }).click();
  await page.getByText('A sturdy week, adventurer.').waitFor({ timeout: 4000 }).catch(() => check(false, 'no reply from Earth Online AI for a guest'));
  check(db.guests === 1 && db.guestUsed.checkin === 1, 'the check-in did not go through a guest account');
  check(!(await page.evaluate(() => localStorage.getItem('earth-online/auth'))), 'the guest session was stored as a sign-in');
  await tab(page, 'Settings');
  const panel = page.locator('[data-earth-ai=guest]');
  await panel.getByText('Check-ins: 1 of 1 in the last 7 days').waitFor({ timeout: 3000 }).catch(() => check(false, 'Settings does not show the guest allowance'));
  check((await panel.locator('.tier-chip').textContent()) === 'Guest', 'the allowance is not labelled Guest');
  check((await page.locator('[data-sync=signed-out]').count()) === 1, 'using Earth Online AI as a guest signed the player in');
  await panel.scrollIntoViewIfNeeded();
  await shot(page, 'earth-ai-guest');
  await noSideScroll(page, 'guest Earth Online AI panel');
  db.aiLimitExpected = true;
  await tab(page, 'Check-in');
  await page.locator('textarea').fill('Wed: swim.');
  await page.getByRole('button', { name: 'Send to Game Master' }).click();
  await page.getByText(/on Guest\..*Sign in .* for a bigger free allowance/).waitFor({ timeout: 3000 }).catch(() => check(false, 'a guest at the limit is not told to sign in'));
  // After a reload the same guest account answers (still at its limit).
  await page.reload();
  await enterGame(page);
  await tab(page, 'Check-in');
  await page.locator('textarea').fill('Thu: rest.');
  await page.getByRole('button', { name: 'Send to Game Master' }).click();
  await page.getByText(/on Guest\./).waitFor({ timeout: 3000 }).catch(() => check(false, 'no answer after a reload'));
  db.aiLimitExpected = false;
  check(db.guests === 1, 'a second guest account was made instead of reusing the first');
  check(db.writes === 0, 'a guest uploaded a save');
  await page.context().close();
}

async function cloudSync(browser, url) {
  const db = { row: null, writes: 0, profile: { player_no: 1, created_at: '2026-12-30T09:00:00Z' } };
  const synced = (page) =>
    page.locator('[data-sync=synced]').waitFor({ timeout: 6000 }).catch(() => check(false, 'never reached "Synced"'));
  const signIn = async (page) => {
    await tab(page, 'Settings');
    await page.getByLabel('Email', { exact: true }).fill('smoke@example.com');
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await page.getByLabel('Code', { exact: true }).fill('12345678');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  const addTask = async (page, title) => {
    await page.evaluate(([key, t]) => {
      const s = JSON.parse(localStorage.getItem(key));
      s.tasks.push({ id: `task-${t}`, title: t, statId: 'int', points: 1, repeat: 'weekly', createdAt: '' });
      localStorage.setItem(key, JSON.stringify(s));
    }, [STORAGE_KEY, title]);
    await page.reload();
    await enterGame(page);
  };
  const comeBack = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const cloudHas = async (test, message) => {
    for (let i = 0; i < 40 && !(db.row && test(db.row.data)); i++) await new Promise((r) => setTimeout(r, 150));
    check(Boolean(db.row && test(db.row.data)), message);
  };

  begin('sync: laptop signs in and uploads its save');
  const save = seededSave('classic');
  save.settings.openaiApiKey = 'sk-smoke-secret';
  const laptop = await newPage(browser, { save, viewport: { width: 1280, height: 800 }, db });
  await laptop.goto(url);
  await enterGame(laptop);
  await signIn(laptop);
  await synced(laptop);
  await cloudHas((d) => d.settings.characterName === 'Smoke Tester', 'the save was not uploaded');
  await laptop.locator('[data-player-no]').waitFor({ timeout: 4000 }).catch(() => check(false, 'no player card after signing in'));
  check((await laptop.locator('.player-card-title').textContent())?.includes('GENESIS PLAYER #0001'), 'the player card has the wrong number');

  begin('sync: the player card saves as a picture where sharing is not available');
  await laptop.evaluate(() => Object.defineProperty(Navigator.prototype, 'canShare', { value: () => false, configurable: true }));
  const [download] = await Promise.all([
    laptop.waitForEvent('download', { timeout: 5000 }).catch(() => null),
    laptop.getByRole('button', { name: 'Share my card' }).click(),
  ]);
  check(Boolean(download?.suggestedFilename().match(/^earth-online-player-1\.png$/)), 'sharing the card saved no picture');
  if (download && process.env.SMOKE_SHOTS) await download.saveAs(join(process.env.SMOKE_SHOTS, 'player-card.png'));
  await laptop.locator('[data-sync]').scrollIntoViewIfNeeded();
  await shot(laptop, 'sync-laptop');

  begin('membership: Free to start, a Beta code, and the pass on the card');
  const membership = laptop.locator('.membership');
  await membership.waitFor({ timeout: 4000 }).catch(() => check(false, 'no Membership section after signing in'));
  check((await membership.locator('.tier-chip').textContent()) === 'Free', 'a new account should be on Free');
  check((await membership.locator('.device-row').count()) === 1 && (await membership.locator('.device-row').textContent()).includes('This device'), 'this device is not listed');
  const keyBox = laptop.getByLabel('License key');
  await keyBox.fill('earth beta 2345 678');
  check((await keyBox.inputValue()) === 'EARTH-BETA-2345-678', 'the code box does not format what is typed');
  await laptop.getByRole('button', { name: 'Redeem' }).click();
  check((await membership.getByRole('status').textContent())?.includes('EARTH-XXXX-XXXX-XXXX'), 'a short code is not explained');
  await keyBox.fill('EARTH-WXYZ-2345-6789');
  await laptop.getByRole('button', { name: 'Redeem' }).click();
  await membership.getByText("That code doesn't exist").waitFor({ timeout: 3000 }).catch(() => check(false, 'a wrong code is not explained'));
  await keyBox.fill('earthbeta23456789');
  await laptop.getByRole('button', { name: 'Redeem' }).click();
  await membership.getByText('Code redeemed.').waitFor({ timeout: 3000 }).catch(() => check(false, 'redeeming a good code said nothing'));
  check((await membership.locator('.tier-chip').textContent()) === 'Beta Tester', 'the tier did not change to Beta Tester');
  check((await keyBox.inputValue()) === '', 'the code box was not cleared');
  check((await laptop.locator('.player-card-pass').textContent()) === 'Beta Tester Pass', 'the player card has no Beta Tester Pass');
  check((await membership.locator('[data-device-active=true]').count()) === 1, 'the laptop should count towards the Beta tier');
  await membership.scrollIntoViewIfNeeded();
  await shot(laptop, 'membership-laptop');

  begin('Earth Online AI: free once signed in, with a weekly allowance');
  await laptop.getByRole('radio', { name: /^Earth Online AI/ }).click();
  const aiPanel = laptop.locator('[data-earth-ai=signed-in]');
  await aiPanel.waitFor({ timeout: 3000 }).catch(() => check(false, 'Earth Online AI does not show as ready when signed in'));
  await aiPanel.getByText('Check-ins: 0 of 2 in the last 7 days').waitFor({ timeout: 3000 }).catch(() => check(false, 'Settings does not show the allowance'));
  await aiPanel.scrollIntoViewIfNeeded();
  await shot(laptop, 'earth-ai-settings');
  await tab(laptop, 'Check-in');
  await laptop.locator('textarea').fill('Mon: gym. Tue: gym.');
  check((await laptop.locator('[data-char-count]').textContent())?.includes('/ 3,000 characters'), 'the check-in page does not show the character limit');
  await laptop.locator('textarea').fill('x'.repeat(3001));
  check(await laptop.getByRole('button', { name: 'Send to Game Master' }).isDisabled(), 'notes over the limit can still be sent');
  await laptop.locator('textarea').fill('Mon: gym. Tue: gym.');
  await laptop.getByRole('button', { name: 'Send to Game Master' }).click();
  await laptop.getByText('A sturdy week, adventurer.').waitFor({ timeout: 4000 }).catch(() => check(false, 'no reply from Earth Online AI'));
  check(db.aiUsed.checkin === 1, 'the check-in did not go to Earth Online AI');
  await tab(laptop, 'Quests');
  await laptop.getByRole('button', { name: /^Suggest/ }).click();
  await laptop.locator('li.suggestion').first().waitFor({ timeout: 3000 }).catch(() => check(false, 'no quests from Earth Online AI'));
  db.aiLimitExpected = true;
  await laptop.getByRole('button', { name: /^Suggest/ }).click();
  await laptop.getByText(/used all 1 quest suggestion in the last 7 days on Beta Tester/).waitFor({ timeout: 3000 }).catch(() => check(false, 'the used-up allowance is not explained'));
  await shot(laptop, 'earth-ai-limit');
  db.aiLimitExpected = false;
  await tab(laptop, 'Settings');

  begin('sync: a new phone gets the character');
  const phone = await newPage(browser, { viewport: { width: 390, height: 844 }, db });
  await phone.goto(url);
  await enterGame(phone);
  await tab(phone, 'Settings');
  await phone.locator('[data-sync]').scrollIntoViewIfNeeded();
  await shot(phone, 'sync-phone-signed-out');
  await signIn(phone);
  await synced(phone);
  await noSideScroll(phone, 'settings with sync');

  begin('membership: a second device waits for a place, and gets one when the first is removed');
  const phoneMembership = phone.locator('.membership');
  await phoneMembership.locator('[data-device-waiting]').waitFor({ timeout: 4000 }).catch(() => check(false, 'the phone should wait for a device place'));
  await phoneMembership.scrollIntoViewIfNeeded();
  await shot(phone, 'membership-phone-waiting');
  await phoneMembership.locator('.device-row', { hasNotText: 'This device' }).getByRole('button', { name: 'Remove' }).click();
  await phoneMembership.locator('[data-device-waiting]').waitFor({ state: 'detached', timeout: 3000 }).catch(() => check(false, 'removing the laptop did not free its place'));
  check((await phoneMembership.locator('.device-row').count()) === 1, 'the removed device is still listed');
  await noSideScroll(phone, 'settings with membership');
  await tab(phone, 'Character');
  check((await phone.locator('h1').first().textContent())?.includes('Smoke Tester'), 'the character did not arrive');
  check((await phone.locator('.toast').count()) === 0, 'progress from another device was announced as new');
  await tab(laptop, 'Character');
  check((await attributeValues(phone)).join() === (await attributeValues(laptop)).join(), 'the devices show different stats');

  begin('sync: changes on both devices are combined');
  await addTask(laptop, 'laptop-task');
  await cloudHas((d) => d.tasks.some((t) => t.title === 'laptop-task'), 'the laptop change was not uploaded');
  await addTask(phone, 'phone-task');
  const both = (d) => ['laptop-task', 'phone-task'].every((x) => d.tasks.some((t) => t.title === x));
  await cloudHas(both, 'the cloud save lost one of the changes');
  await comeBack(laptop);
  await tab(laptop, 'Quests');
  for (const title of ['laptop-task', 'phone-task']) {
    await laptop.locator('li.task', { hasText: title }).waitFor({ timeout: 4000 }).catch(() => check(false, `laptop is missing ${title}`));
  }

  begin('sync: devices settle instead of uploading back and forth');
  await comeBack(phone);
  await phone.waitForTimeout(2000);
  const writes = db.writes;
  for (const page of [laptop, phone, laptop]) {
    await comeBack(page);
    await page.waitForTimeout(1500);
  }
  check(db.writes === writes, `${db.writes - writes} uploads with nothing changed`);

  begin('sync: signing out keeps the character here');
  await tab(phone, 'Settings');
  await phone.getByRole('button', { name: 'Sign out' }).click();
  await phone.locator('[data-sync=signed-out]').waitFor({ timeout: 3000 }).catch(() => check(false, 'did not sign out'));
  await phone.reload();
  await enterGame(phone);
  await tab(phone, 'Quests');
  await phone.locator('li.task', { hasText: 'phone-task' }).waitFor({ timeout: 4000 }).catch(() => check(false, 'signing out lost data'));

  begin('sync: the email limit is explained');
  db.emailLimit = true;
  await tab(phone, 'Settings');
  await phone.getByLabel('Email', { exact: true }).fill('smoke@example.com');
  await phone.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await phone.getByText('Too many sign-in emails were sent in the last hour').waitFor({ timeout: 4000 }).catch(() => check(false, 'no explanation of the email limit'));
  db.emailLimit = false;

  begin('sync: a tablet signs in by opening the emailed link');
  const tablet = await newPage(browser, { viewport: { width: 820, height: 1180 }, db });
  await tablet.goto(`${url}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`);
  await enterGame(tablet);
  await tablet.getByText('That sign-in link has expired').waitFor({ timeout: 4000 }).catch(() => check(false, 'no explanation for an expired link'));
  check(!tablet.url().includes('error'), 'the failed link stayed in the address');
  await tablet.goto('about:blank'); // an emailed link always opens a fresh page
  await tablet.goto(`${url}#${db.link}`);
  await enterGame(tablet);
  await synced(tablet);
  check(tablet.url().endsWith('#settings'), `the address still holds the link: ${tablet.url()}`);
  await tab(tablet, 'Quests');
  await tablet.locator('li.task', { hasText: 'phone-task' }).waitFor({ timeout: 4000 }).catch(() => check(false, 'the tablet did not get the character'));
  await tablet.context().close();

  begin('sync: a device with its own character asks before touching anything');
  await addTask(phone, 'while-signed-out');
  await signIn(phone);
  await phone.locator('[data-sync=choose]').waitFor({ timeout: 4000 }).catch(() => check(false, 'no question asked'));
  await noSideScroll(phone, 'sync question');
  await phone.locator('[data-sync]').scrollIntoViewIfNeeded();
  await shot(phone, 'sync-choice');
  check(!db.row.data.tasks.some((t) => t.title === 'while-signed-out'), 'uploaded before the player answered');
  await phone.getByRole('button', { name: 'Merge both' }).click();
  await cloudHas((d) => both(d) && d.tasks.some((t) => t.title === 'while-signed-out'), 'merging lost something');
  await laptop.context().close();
  await phone.context().close();
}

async function journalEncryption(browser, url) {
  const db = { row: null, writes: 0, profile: { player_no: 1, created_at: '2026-12-30T09:00:00Z' } };
  const SECRET = 'Mon: gym after work';
  const signIn = async (page) => {
    await tab(page, 'Settings');
    await page.getByLabel('Email', { exact: true }).fill('smoke@example.com');
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await page.getByLabel('Code', { exact: true }).fill('12345678');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  const synced = (page, what) => page.locator('[data-sync=synced]').waitFor({ timeout: 6000 }).catch(() => check(false, `${what}: never reached "Synced"`));
  const cloudHas = async (test, message) => {
    for (let i = 0; i < 40 && !(db.row && test(db.row.data)); i++) await new Promise((r) => setTimeout(r, 150));
    check(Boolean(db.row && test(db.row.data)), message);
  };
  const comeBack = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  begin('journal encryption: turning it on takes a saved and confirmed recovery code');
  const laptop = await newPage(browser, { save: seededSave('classic'), viewport: { width: 1280, height: 800 }, db });
  await laptop.goto(url);
  await enterGame(laptop);
  await signIn(laptop);
  await synced(laptop, 'laptop');
  await cloudHas((d) => JSON.stringify(d.checkins).includes(SECRET), 'the journal was not uploaded before encryption');
  const panel = laptop.locator('[data-journal]');
  check((await panel.getAttribute('data-journal')) === 'off', 'encryption should start off');
  await laptop.getByRole('button', { name: 'Encrypt my journals' }).click();
  const code = (await laptop.locator('[data-recovery-code]').textContent()).replace(/(.{4})(?=.)/g, '$1-');
  check(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(code), `the recovery code looks wrong: ${code}`);
  await laptop.locator('[data-journal=setup]').scrollIntoViewIfNeeded();
  await shot(laptop, 'journal-setup');
  await laptop.getByRole('button', { name: "I've saved it" }).click();
  await laptop.getByLabel('Confirm recovery code').fill('AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA');
  await laptop.getByRole('button', { name: 'Turn on encryption' }).click();
  check(await laptop.getByText("That doesn't match the code").isVisible(), 'a wrong code is accepted at confirmation');
  check(!db.row.data.settings.journalKeyId, 'encryption turned on before the code was confirmed');
  await laptop.getByLabel('Confirm recovery code').fill(code.toLowerCase().replace(/-/g, ' '));
  await laptop.getByRole('button', { name: 'Turn on encryption' }).click();
  await laptop.locator('[data-journal=on]').waitFor({ timeout: 3000 }).catch(() => check(false, 'encryption did not turn on'));
  await cloudHas(
    (d) => Boolean(d.settings.journalKeyId) && d.checkins.length > 0 && d.checkins.every((c) => !c.schedule || c.schedule.startsWith('e1:')),
    'the uploaded journal is not sealed',
  );
  check(!JSON.stringify(db.row.data).includes(SECRET), 'journal text reached the server readable');
  check(db.row.data.checkins[0].applied && db.row.data.settings.characterName === 'Smoke Tester', 'stats and settings should stay readable');
  check(JSON.stringify(await laptop.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).includes('gym after work'), 'the journal should stay readable on the device');
  await laptop.locator('[data-journal=on]').scrollIntoViewIfNeeded();
  await shot(laptop, 'journal-on');

  begin('journal encryption: a new device waits for the recovery code and uploads nothing');
  const phone = await newPage(browser, { viewport: { width: 390, height: 844 }, db });
  await phone.goto(url);
  await enterGame(phone);
  await signIn(phone);
  await phone.locator('[data-sync=locked]').waitFor({ timeout: 6000 }).catch(() => check(false, 'a device without the code did not lock'));
  const before = db.writes;
  await phone.locator('[data-journal=locked]').scrollIntoViewIfNeeded();
  await shot(phone, 'journal-locked');
  await noSideScroll(phone, 'locked sync');
  await phone.getByLabel('Recovery code').fill('AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA');
  await phone.getByRole('button', { name: 'Unlock' }).click();
  await phone.getByText('That is not the recovery code for this account').waitFor({ timeout: 3000 }).catch(() => check(false, 'a wrong code is not explained'));
  check(db.writes === before, 'a locked device uploaded');
  await phone.getByLabel('Recovery code').fill(code);
  await phone.getByRole('button', { name: 'Unlock' }).click();
  await synced(phone, 'phone after unlocking');
  await tab(phone, 'History');
  check(JSON.stringify(await phone.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)).includes('gym after work'), 'the phone cannot read the journal after unlocking');

  begin('journal encryption: devices settle, and stopping uploads journals readable again');
  await comeBack(laptop);
  await laptop.waitForTimeout(1500);
  const writes = db.writes;
  for (const page of [phone, laptop, phone]) {
    await comeBack(page);
    await page.waitForTimeout(1500);
  }
  check(db.writes === writes, `${db.writes - writes} uploads with nothing changed while encrypted`);
  await tab(laptop, 'Settings');
  await laptop.getByRole('button', { name: 'Stop encrypting' }).click();
  await cloudHas((d) => !d.settings.journalKeyId && JSON.stringify(d.checkins).includes(SECRET), 'stopping did not upload readable journals');
  await laptop.locator('[data-journal=off]').waitFor({ timeout: 3000 }).catch(() => check(false, 'the panel does not show encryption off'));
  check(!(await laptop.evaluate(() => localStorage.getItem('earth-online/journal-key'))), 'the laptop kept the recovery code after stopping');
  await tab(phone, 'Settings');
  await comeBack(phone);
  await synced(phone, 'phone after stopping');
  for (let i = 0; i < 20 && (await phone.evaluate(() => localStorage.getItem('earth-online/journal-key'))); i++) await phone.waitForTimeout(150);
  check(!(await phone.evaluate(() => localStorage.getItem('earth-online/journal-key'))), 'the phone kept the recovery code after encryption stopped');
  await laptop.context().close();
  await phone.context().close();
}

/** dist/ may have no sync project configured, so sync is tested on a separate build pointed at the mock. */
async function withCloudBuild(run) {
  const outDir = mkdtempSync(join(tmpdir(), 'earth-smoke-'));
  process.env.VITE_SUPABASE_URL = CLOUD_URL;
  process.env.VITE_SUPABASE_KEY = 'sb_publishable_smoke';
  let server;
  try {
    await build({ build: { outDir, emptyOutDir: true }, logLevel: 'error' });
    server = await preview({ build: { outDir }, preview: { port: 4327, strictPort: false, open: false }, logLevel: 'error' });
    await run(server.resolvedUrls?.local?.[0] ?? 'http://localhost:4327/');
  } finally {
    if (server) await new Promise((resolve) => server.httpServer.close(resolve));
    rmSync(outDir, { recursive: true, force: true });
  }
}

// ---------- run ----------

const server = await preview({ preview: { port: 4317, strictPort: false, open: false }, logLevel: 'error' });
const url = server.resolvedUrls?.local?.[0] ?? 'http://localhost:4317/';
let browser;
try {
  browser = await launch();
  await freshStart(browser, url);
  await fullTour(browser, url, { width: 1280, height: 800 }, 'desktop', 'orbit');
  await fullTour(browser, url, { width: 390, height: 844 }, 'phone', 'classic');
  await tutorialOnPhone(browser, url);
  await legalPages(browser, url);
  await aiServices(browser, url);
  await chinese(browser, url);
  await withCloudBuild(async (cloudUrl) => {
    await guestAi(browser, cloudUrl);
    await cloudSync(browser, cloudUrl);
    await journalEncryption(browser, cloudUrl);
    await adminConsole(browser, cloudUrl);
  });
} catch (e) {
  failures.push(`${step}: ${e?.message ?? e}`);
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}

if (failures.length) {
  console.log(`\nSmoke test FAILED (${failures.length}):`);
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
console.log('\nSmoke test passed.');
