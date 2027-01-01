import { describe, expect, it } from 'vitest';
import { handle, ipHash, openAiBody, parseRequest, secretKey, type Deps } from './handler';

const SCHEMA = { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'], additionalProperties: false };
const BODY = { kind: 'checkin', system: 'You are the Game Master.', user: 'My week: ran twice.', schemaName: 'week_analysis', schema: SCHEMA, device: 'dev-0123456789abcdef' };
const ENV = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_abc' }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_xyz' }),
  OPENAI_API_KEY: 'sk-test',
};

type Call = { url: string; init?: RequestInit; body?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A fake network: answers auth, the three database functions and OpenAI, and remembers every call. */
function fakeNet(opts: { user?: object | null; begin?: object; openai?: (body: any) => Response } = {}) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, init, body });
    const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
    if (url.endsWith('/auth/v1/user')) {
      const user = opts.user === undefined ? { id: 'u1', email_confirmed_at: '2026-12-31T00:00:00Z' } : opts.user;
      return user ? reply(200, user) : reply(401, { msg: 'bad jwt' });
    }
    if (url.endsWith('/rpc/ai_begin')) return reply(200, opts.begin ?? { ok: true, usageId: 7, tier: 'beta', model: 'gpt-6-luna', reasoning: 'none', maxOutput: 1000 });
    if (url.endsWith('/rpc/ai_finish')) return reply(200, 0.0009);
    if (url.endsWith('/rpc/ai_usage_summary')) return reply(200, { tier: 'beta', used: { checkin: 1 } });
    if (url.includes('api.openai.com')) {
      return opts.openai?.(body) ?? reply(200, {
        choices: [{ message: { content: '{"summary":"Good week"}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 4000, completion_tokens: 1000 },
      });
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  return { calls, deps: { env: ENV, fetch, now: () => new Date('2027-01-01T10:00:00Z') } satisfies Deps };
}

const post = (body: unknown = BODY, token = 'user.jwt.token') =>
  new Request('https://proj.supabase.co/functions/v1/game-master', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
    body: JSON.stringify(body),
  });

describe('game-master function', () => {
  it('runs a request end to end and records its tokens', async () => {
    const net = fakeNet();
    const res = await handle(post(), net.deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: '{"summary":"Good week"}', model: 'gpt-6-luna', tier: 'beta', usage: { tier: 'beta', used: { checkin: 1 } } });

    const begin = net.calls.find((c) => c.url.endsWith('/rpc/ai_begin'))!;
    expect(begin.body).toMatchObject({ uid: 'u1', kind: 'checkin', device: BODY.device, chars: BODY.system.length + BODY.user.length });
    expect(begin.body.ip_hash).toBe(await ipHash('203.0.113.9', new Date('2027-01-01T10:00:00Z')));
    expect(begin.init?.headers).toMatchObject({ apikey: 'sb_secret_abc' });
    expect((begin.init?.headers as Record<string, string>).Authorization).toBeUndefined();

    const openai = net.calls.find((c) => c.url.includes('openai'))!;
    expect(openai.init?.headers).toMatchObject({ Authorization: 'Bearer sk-test' });
    expect(openai.body).toMatchObject({ model: 'gpt-6-luna', max_completion_tokens: 1000, reasoning_effort: 'none', store: false });
    expect(openai.body.response_format.json_schema).toMatchObject({ name: 'week_analysis', strict: true });

    expect(net.calls.find((c) => c.url.endsWith('/rpc/ai_finish'))!.body).toEqual({ usage_id: 7, input_tokens: 4000, output_tokens: 1000, ok: true });
  });

  it('turns away signed-out and unconfirmed callers before anything costs money', async () => {
    for (const user of [null, { id: 'u3', email_confirmed_at: null }]) {
      const net = fakeNet({ user });
      const res = await handle(post(), net.deps);
      expect([401, 403]).toContain(res.status);
      expect(await res.json()).toEqual({ error: 'sign_in' });
      expect(net.calls.some((c) => c.url.includes('rpc') || c.url.includes('openai'))).toBe(false);
    }
    const net = fakeNet();
    expect((await handle(post(BODY, 'sb_publishable_xyz'), net.deps)).status).toBe(401);
  });

  it('serves guests (anonymous accounts); the database gives them the guest tier', async () => {
    const net = fakeNet({ user: { id: 'g1', is_anonymous: true, email: '' }, begin: { ok: true, usageId: 8, tier: 'guest', model: 'gpt-6-luna', reasoning: 'none', maxOutput: 1000 } });
    const res = await handle(post(), net.deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ tier: 'guest' });
    expect(net.calls.find((c) => c.url.endsWith('/rpc/ai_begin'))!.body).toMatchObject({ uid: 'g1' });
  });

  it('passes on a refusal from ai_begin without calling OpenAI', async () => {
    const net = fakeNet({ begin: { ok: false, error: 'limit', kind: 'checkin', limit: 2, resetAt: '2027-01-05T00:00:00Z' } });
    const res = await handle(post(), net.deps);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: 'limit', limit: 2 });
    expect(net.calls.some((c) => c.url.includes('openai'))).toBe(false);
  });

  it('retries without reasoning_effort when the model refuses it, and records failures', async () => {
    let tries = 0;
    const net = fakeNet({
      openai: (body) => {
        tries++;
        if ('reasoning_effort' in body) return new Response(JSON.stringify({ error: { param: 'reasoning_effort', message: 'unsupported' } }), { status: 400 });
        return new Response(JSON.stringify({ choices: [{ message: { content: '{}' }, finish_reason: 'length' }], usage: { prompt_tokens: 10, completion_tokens: 1000 } }));
      },
    });
    const res = await handle(post(), net.deps);
    expect(tries).toBe(2);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: 'cut_off' });
    expect(net.calls.find((c) => c.url.endsWith('/rpc/ai_finish'))!.body).toEqual({ usage_id: 7, input_tokens: 10, output_tokens: 1000, ok: false });
  });

  it('refuses malformed requests and answers CORS preflight', async () => {
    expect(parseRequest({ ...BODY, kind: 'poem' })).toBe('unknown kind');
    expect(parseRequest({ ...BODY, schemaName: 'Bad Name' })).toBe('bad schema name');
    expect(parseRequest({ ...BODY, user: 'x'.repeat(100_001) })).toBe('prompt too long');
    const net = fakeNet();
    expect((await handle(post({ ...BODY, kind: 'poem' }), net.deps)).status).toBe(400);
    const pre = await handle(new Request('https://x/functions/v1/game-master', { method: 'OPTIONS' }), net.deps);
    expect(pre.headers.get('Access-Control-Allow-Headers')).toContain('authorization');
  });

  it('says when it is not set up', async () => {
    const net = fakeNet();
    const res = await handle(post(), { ...net.deps, env: { ...ENV, OPENAI_API_KEY: undefined } });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'not_configured' });
  });

  it('reads the new and the legacy service key', () => {
    expect(secretKey({ SUPABASE_SECRET_KEYS: '{"default":"sb_secret_1"}' })).toBe('sb_secret_1');
    expect(secretKey({ SUPABASE_SERVICE_ROLE_KEY: 'eyJlegacy' })).toBe('eyJlegacy');
    expect(openAiBody(parseRequest(BODY) as never, 'm', 500, null)).not.toHaveProperty('reasoning_effort');
  });
});
