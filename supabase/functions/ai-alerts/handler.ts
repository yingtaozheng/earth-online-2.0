// Emails the owner when Earth Online AI raises a warning (the same ones the admin console shows, from ai_alerts() in
// 20270101_hosted_ai_guests.sql). pg_cron calls this every 10 minutes (20270101_hosted_ai_alert_schedule.sql).
//
// It asks the database for warnings not yet mailed today (ai_alerts_pending), sends them as one email through Resend
// from no-reply@earthlog.online to admin@earthlog.online, then records them (ai_alerts_sent), so each warning is
// mailed at most once per UTC day and a failed send is tried again next time. Anyone may call it: all it can do is
// send warnings that are due to the owner's own address. No player data beyond an email address is in the mail.
//
// Only web-standard APIs, so handler.test.ts runs it in Vitest with a fake network.

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEYS?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  RESEND_API_KEY?: string;
  ALERT_EMAIL_TO?: string;
}

export interface Deps {
  env: Env;
  fetch: typeof fetch;
}

export interface Alert {
  kind: string;
  key: string;
  text: string;
  email?: string;
}

export const FROM = 'Earth Online <no-reply@earthlog.online>';
export const TO = 'admin@earthlog.online';
const ADMIN_URL = 'https://earthlog.online/admin/#ai';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export function secretKey(env: Env): string | null {
  try {
    const keys = env.SUPABASE_SECRET_KEYS ? (JSON.parse(env.SUPABASE_SECRET_KEYS) as Record<string, string>) : {};
    return keys.default ?? Object.values(keys)[0] ?? env.SUPABASE_SERVICE_ROLE_KEY ?? null;
  } catch {
    return env.SUPABASE_SERVICE_ROLE_KEY ?? null;
  }
}

const serviceHeaders = (key: string) => ({
  apikey: key,
  ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
  'Content-Type': 'application/json',
});

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The email for a batch of warnings: subject, plain text and simple HTML (no images, no tracking). */
export function alertEmail(alerts: Alert[]) {
  const urgent = alerts.some((a) => a.kind === 'site_paused');
  const subject = urgent
    ? 'Earth Online AI is paused for today'
    : alerts.length === 1
      ? `Earth Online AI warning: ${alerts[0].text}`
      : `Earth Online AI: ${alerts.length} warnings`;
  const line = (a: Alert) => (a.email ? `${a.email}: ${a.text}` : a.text);
  const text = [
    'Earth Online AI raised these warnings (each is emailed once per UTC day):',
    '',
    ...alerts.map((a) => `- ${line(a)}`),
    '',
    `Details, limits and blocking: ${ADMIN_URL}`,
  ].join('\n');
  const html = [
    '<p>Earth Online AI raised these warnings (each is emailed once per UTC day):</p>',
    `<ul>${alerts.map((a) => `<li>${escapeHtml(line(a))}</li>`).join('')}</ul>`,
    `<p><a href="${ADMIN_URL}">Open the admin console</a> for details, limits and blocking.</p>`,
  ].join('\n');
  return { subject: subject.slice(0, 200), text, html };
}

async function rpc(deps: Deps, key: string, fn: string, args: object) {
  const res = await deps.fetch(`${deps.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: serviceHeaders(key),
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${fn}: ${res.status}`);
  return res.json();
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  const key = secretKey(deps.env);
  if (!deps.env.SUPABASE_URL || !key) return json(503, { error: 'not_configured' });

  let alerts: Alert[];
  try {
    alerts = ((await rpc(deps, key, 'ai_alerts_pending', {})) as Alert[]) ?? [];
  } catch {
    return json(502, { error: 'database' });
  }
  if (!alerts.length) return json(200, { sent: 0 });
  // Without the key nothing is marked sent, so the warnings go out once the key is added.
  if (!deps.env.RESEND_API_KEY) return json(503, { error: 'no_resend_key', pending: alerts.length });

  const mail = alertEmail(alerts);
  const res = await deps.fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${deps.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [deps.env.ALERT_EMAIL_TO || TO], ...mail }),
  }).catch(() => null);
  if (!res?.ok) return json(502, { error: 'resend', status: res?.status ?? 0 });

  try {
    await rpc(deps, key, 'ai_alerts_sent', { alerts });
  } catch {
    return json(502, { error: 'database' });
  }
  return json(200, { sent: alerts.length });
}
