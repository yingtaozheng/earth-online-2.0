// The hosted Game Master: the app sends the prompt it built (gameMaster.ts), this checks who is asking and whether
// their tier allows it (ai_begin in 20270101_hosted_ai.sql), calls OpenAI with the owner's key and capped output,
// records the token counts (ai_finish) and sends the reply back. The journal passes through memory only: nothing
// here logs or stores it. The app still validates the reply with parseAnalysis / parseQuestSuggestions.
//
// Only web-standard APIs (fetch, Request, Response, crypto.subtle), so the same code runs in Deno on Supabase and
// in the unit tests (handler.test.ts) with a fake fetch.

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEYS?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_PUBLISHABLE_KEYS?: string;
  SUPABASE_ANON_KEY?: string;
  OPENAI_API_KEY?: string;
}

export interface Deps {
  env: Env;
  fetch: typeof fetch;
  now?: () => Date;
}

export const KINDS = ['checkin', 'quests', 'rules'] as const;
export type Kind = (typeof KINDS)[number];

export interface GameMasterRequest {
  kind: Kind;
  system: string;
  user: string;
  schemaName: string;
  schema: object;
  device: string | null;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/** Checks the request body's shape. Returns the request, or a reason it was refused. */
export function parseRequest(body: unknown): GameMasterRequest | string {
  if (!body || typeof body !== 'object') return 'no body';
  const b = body as Record<string, unknown>;
  if (!KINDS.includes(b.kind as Kind)) return 'unknown kind';
  if (typeof b.system !== 'string' || typeof b.user !== 'string') return 'system and user must be text';
  if (b.system.length + b.user.length > 100_000) return 'prompt too long';
  if (typeof b.schemaName !== 'string' || !/^[a-z_]{1,64}$/.test(b.schemaName)) return 'bad schema name';
  if (!b.schema || typeof b.schema !== 'object' || JSON.stringify(b.schema).length > 20_000) return 'bad schema';
  const device = typeof b.device === 'string' && b.device.length <= 128 ? b.device : null;
  return { kind: b.kind as Kind, system: b.system, user: b.user, schemaName: b.schemaName, schema: b.schema, device };
}

/** The first secret (service) key, from the new JSON dictionary or the legacy variable. */
export function secretKey(env: Env): string | null {
  try {
    const keys = env.SUPABASE_SECRET_KEYS ? (JSON.parse(env.SUPABASE_SECRET_KEYS) as Record<string, string>) : {};
    return keys.default ?? Object.values(keys)[0] ?? env.SUPABASE_SERVICE_ROLE_KEY ?? null;
  } catch {
    return env.SUPABASE_SERVICE_ROLE_KEY ?? null;
  }
}

export function publishableKey(env: Env): string | null {
  try {
    const keys = env.SUPABASE_PUBLISHABLE_KEYS ? (JSON.parse(env.SUPABASE_PUBLISHABLE_KEYS) as Record<string, string>) : {};
    return keys.default ?? Object.values(keys)[0] ?? env.SUPABASE_ANON_KEY ?? null;
  } catch {
    return env.SUPABASE_ANON_KEY ?? null;
  }
}

/** Headers for calling the database as the service: new `sb_secret_` keys go only in `apikey`. */
const serviceHeaders = (key: string) => ({
  apikey: key,
  ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
  'Content-Type': 'application/json',
});

/** sha256 of the IP and the UTC day: enough to count requests per IP per day, not to find the address. */
export async function ipHash(ip: string | null, now: Date): Promise<string | null> {
  if (!ip) return null;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${now.toISOString().slice(0, 10)}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function clientIp(req: Request): string | null {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || null;
}

/** The Chat Completions body: strict JSON schema, capped output, thinking as low as the settings say, not stored. */
export function openAiBody(r: GameMasterRequest, model: string, maxOutput: number, reasoning: string | null) {
  return {
    model,
    messages: [
      { role: 'system', content: r.system },
      { role: 'user', content: r.user },
    ],
    response_format: { type: 'json_schema', json_schema: { name: r.schemaName, strict: true, schema: r.schema } },
    max_completion_tokens: maxOutput,
    store: false,
    ...(reasoning ? { reasoning_effort: reasoning } : {}),
  };
}

type Upstream =
  | { ok: true; text: string; input: number; output: number }
  | { ok: false; error: 'cut_off' | 'declined' | 'upstream'; message: string; input: number; output: number };

/** Calls OpenAI once more without `reasoning_effort` if the model refuses that setting. */
export async function callOpenAi(deps: Deps, body: ReturnType<typeof openAiBody>): Promise<Upstream> {
  const send = (b: object) =>
    deps.fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${deps.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(b),
    });
  let res: Response;
  try {
    res = await send(body);
    if (res.status === 400 && 'reasoning_effort' in body) {
      const err = await res.clone().json().catch(() => null);
      if (err?.error?.param === 'reasoning_effort' || /reasoning_effort/.test(err?.error?.message ?? '')) {
        const { reasoning_effort: _ignored, ...rest } = body;
        res = await send(rest);
      }
    }
  } catch {
    return { ok: false, error: 'upstream', message: 'Could not reach OpenAI.', input: 0, output: 0 };
  }
  const data = await res.json().catch(() => null);
  const input = Number(data?.usage?.prompt_tokens ?? 0);
  const output = Number(data?.usage?.completion_tokens ?? 0);
  if (!res.ok) {
    return { ok: false, error: 'upstream', message: data?.error?.message ?? `OpenAI answered ${res.status}`, input, output };
  }
  const choice = data?.choices?.[0];
  if (choice?.message?.refusal) return { ok: false, error: 'declined', message: String(choice.message.refusal), input, output };
  if (choice?.finish_reason === 'length') return { ok: false, error: 'cut_off', message: 'The reply was cut off.', input, output };
  return { ok: true, text: String(choice?.message?.content ?? ''), input, output };
}

async function rpc(deps: Deps, key: string, fn: string, args: object) {
  const res = await deps.fetch(`${deps.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: serviceHeaders(key),
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${fn}: ${res.status} ${await res.text()}`);
  return res.json();
}

/**
 * Who sent this: an account with a confirmed email, or a guest (anonymous account, which the database gives the guest
 * tier), or null. An email account that was never confirmed is turned away.
 */
async function currentUser(deps: Deps, req: Request): Promise<{ id: string } | null | 'unconfirmed'> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const apikey = publishableKey(deps.env);
  if (!token || !apikey || token.startsWith('sb_')) return null;
  const res = await deps.fetch(`${deps.env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const user = await res.json().catch(() => null);
  if (!user?.id) return null;
  if (!user.is_anonymous && !user.email_confirmed_at) return 'unconfirmed';
  return { id: String(user.id) };
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'method' });

  const key = secretKey(deps.env);
  if (!deps.env.SUPABASE_URL || !key || !deps.env.OPENAI_API_KEY) return json(503, { error: 'not_configured' });

  const user = await currentUser(deps, req);
  if (!user) return json(401, { error: 'sign_in' });
  if (user === 'unconfirmed') return json(403, { error: 'sign_in' });

  const parsed = parseRequest(await req.json().catch(() => null));
  if (typeof parsed === 'string') return json(400, { error: 'bad_request', message: parsed });

  const now = deps.now?.() ?? new Date();
  let begin: Record<string, unknown>;
  try {
    begin = await rpc(deps, key, 'ai_begin', {
      uid: user.id,
      kind: parsed.kind,
      device: parsed.device,
      chars: parsed.system.length + parsed.user.length,
      ip_hash: await ipHash(clientIp(req), now),
    });
  } catch (e) {
    console.error('ai_begin failed', e instanceof Error ? e.message : e);
    return json(500, { error: 'server' });
  }
  if (!begin.ok) return json(429, begin);

  const reply = await callOpenAi(deps, openAiBody(parsed, String(begin.model), Number(begin.maxOutput), (begin.reasoning as string) || null));
  let usage: unknown = null;
  try {
    await rpc(deps, key, 'ai_finish', { usage_id: begin.usageId, input_tokens: reply.input, output_tokens: reply.output, ok: reply.ok });
    usage = await rpc(deps, key, 'ai_usage_summary', { uid: user.id, device: parsed.device });
  } catch (e) {
    console.error('ai_finish failed', e instanceof Error ? e.message : e);
  }
  if (!reply.ok) return json(502, { error: reply.error, message: reply.message, usage });
  return json(200, { text: reply.text, model: begin.model, tier: begin.tier, usage });
}
