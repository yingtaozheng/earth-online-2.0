import { describe, expect, it } from 'vitest';
import { alertEmail, handle, type Alert, type Deps } from './handler';

const ENV = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_abc' }), RESEND_API_KEY: 're_test' };
const ALERTS: Alert[] = [
  { kind: 'site_cost', key: 'site_cost', text: 'Site AI cost today is $6.00 (warning from $5, stop at $10)' },
  { kind: 'burst', key: 'burst:u1', email: 'a<b>@x.com', text: '25 hosted AI requests in the last hour' },
];

type Call = { url: string; init?: RequestInit; body?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

function fakeNet(opts: { pending?: Alert[]; resend?: number } = {}) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, init, body });
    const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
    if (url.endsWith('/rpc/ai_alerts_pending')) return reply(200, opts.pending ?? ALERTS);
    if (url.endsWith('/rpc/ai_alerts_sent')) return reply(200, null);
    if (url === 'https://api.resend.com/emails') return reply(opts.resend ?? 200, { id: 'email_1' });
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  return { calls, deps: (env: object = ENV) => ({ env, fetch }) satisfies Deps };
}

const post = () => new Request('https://proj.supabase.co/functions/v1/ai-alerts', { method: 'POST', body: '{}' });

describe('ai-alerts function', () => {
  it('mails pending warnings to the owner once, then marks them sent', async () => {
    const net = fakeNet();
    const res = await handle(post(), net.deps());
    expect(await res.json()).toEqual({ sent: 2 });
    const mail = net.calls.find((c) => c.url.includes('resend'))!;
    expect(mail.init?.headers).toMatchObject({ Authorization: 'Bearer re_test' });
    expect(mail.body).toMatchObject({ from: 'Earth Online <no-reply@earthlog.online>', to: ['admin@earthlog.online'], subject: 'Earth Online AI: 2 warnings' });
    expect(net.calls.find((c) => c.url.endsWith('/rpc/ai_alerts_sent'))!.body).toEqual({ alerts: ALERTS });
  });

  it('sends nothing when nothing is due', async () => {
    const net = fakeNet({ pending: [] });
    expect(await (await handle(post(), net.deps())).json()).toEqual({ sent: 0 });
    expect(net.calls.some((c) => c.url.includes('resend'))).toBe(false);
  });

  it('keeps warnings pending when the mail cannot go out', async () => {
    const failed = fakeNet({ resend: 500 });
    expect((await handle(post(), failed.deps())).status).toBe(502);
    const noKey = fakeNet();
    const res = await handle(post(), noKey.deps({ ...ENV, RESEND_API_KEY: undefined }));
    expect(await res.json()).toEqual({ error: 'no_resend_key', pending: 2 });
    for (const net of [failed, noKey]) expect(net.calls.some((c) => c.url.endsWith('/rpc/ai_alerts_sent'))).toBe(false);
  });

  it('writes a plain, escaped email and flags a paused site in the subject', () => {
    const mail = alertEmail(ALERTS);
    expect(mail.text).toContain('- a<b>@x.com: 25 hosted AI requests in the last hour');
    expect(mail.html).toContain('a&#60;b&#62;@x.com');
    expect(mail.html).not.toMatch(/<img/);
    expect(alertEmail([{ kind: 'site_paused', key: 'site_paused', text: 'paused' }]).subject).toBe('Earth Online AI is paused for today');
    expect(alertEmail([ALERTS[0]]).subject).toBe(`Earth Online AI warning: ${ALERTS[0].text}`);
  });
});
