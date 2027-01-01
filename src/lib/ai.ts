// The AI services that can play the Game Master. Each one takes the same
// prompt and JSON schema and returns the reply as text; everything about the
// game itself (prompts, validation) lives in gameMaster.ts.
//
// Calls go straight from the browser to the chosen service with the player's
// own API key, which is stored only in this device's localStorage. The exception
// is Earth Online AI (`earth`), which goes through our server function with no key.

import { cloudEnabled } from '../data/cloud';
import { setAiUsage } from '../state/aiUsage';
import type { AiProviderId, AiSettings } from '../types';
import { AI_PROVIDER_IDS } from '../types';
import { callGameMaster } from './cloud';
import { hostedErrorText, type AiKind } from './hostedAi';

export interface AiPrompt {
  system: string;
  user: string;
  schemaName: string;
  schema: object;
  /** What the request is for, which decides which allowance Earth Online AI counts it against. */
  kind: AiKind;
}

export interface AiProvider {
  id: AiProviderId;
  /** What players call it. */
  name: string;
  company: string;
  defaultModel: string;
  keyUrl: string;
  keyPlaceholder: string;
  /** False only for Earth Online AI, which needs a sign-in instead. */
  needsKey: boolean;
  /** One structured-output call. Returns the reply text, which should be JSON but is still untrusted. */
  complete(key: string, model: string, prompt: AiPrompt): Promise<string>;
  /** Chat-capable model ids, newest-looking first. Doubles as the connection test. */
  listModels(key: string): Promise<string[]>;
}

/** Earth Online AI when this build has a Supabase project to run it on. */
export const DEFAULT_PROVIDER: AiProviderId = cloudEnabled ? 'earth' : 'openai';

/** An error whose message can be shown to the player as is. */
export class AiError extends Error {}

const CUT_OFF = 'The reply was cut off before it was finished. Try again, or pick another model.';
const declined = (why: string) => new AiError(`The Game Master declined: ${why}`);

async function request(company: string, url: string, headers: Record<string, string>, body?: object) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new AiError(`Could not reach ${company}. Check your internet connection.`);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const message = json?.error?.message ?? `${res.status} ${res.statusText}`;
    if (isMissingModel(res.status, json)) {
      throw new AiError(
        `${company} says this model isn't available (any more): ${message} Pick another model in Settings → Game Master AI; "Test connection" lists the ones your key can use.`,
      );
    }
    // Google answers 400 rather than 401 for a mistyped key.
    const badKey = res.status === 401 || JSON.stringify(json?.error ?? '').includes('API_KEY_INVALID');
    throw new AiError(badKey ? `${company} rejected your API key: ${message}` : message);
  }
  return json;
}

/** "Model not found" in each service's words: OpenAI's model_not_found, Google's and Anthropic's 404s. */
function isMissingModel(status: number, json: any): boolean {
  const error = json?.error ?? {};
  if (error.code === 'model_not_found') return true;
  return status === 404 && /model/i.test(`${error.message ?? ''} ${error.type ?? ''}`);
}

/** Models a service has shut down, which older saves may still name. They move to the current default. */
export const RETIRED_MODELS: Record<AiProviderId, readonly string[]> = {
  earth: [],
  openai: ['gpt-5-mini', 'gpt-5-mini-2025-08-07', 'gpt-5-nano', 'gpt-5-nano-2025-08-07'],
  gemini: [],
  claude: [],
};

const newestFirst = (ids: string[]) => ids.sort().reverse();
const asList = (v: unknown): any[] => (Array.isArray(v) ? v : []);

const earth: AiProvider = {
  id: 'earth',
  name: 'Earth Online AI',
  company: 'Earth Online',
  defaultModel: 'auto',
  keyUrl: '',
  keyPlaceholder: '',
  needsKey: false,
  async complete(_key, _model, { system, user, schemaName, schema, kind }) {
    const reply = await callGameMaster({ kind, system, user, schemaName, schema });
    if (reply.usage) setAiUsage(reply.usage);
    if (!reply.ok) throw new AiError(reply.error === 'offline' ? 'Could not reach Earth Online. Check your internet connection.' : hostedErrorText(reply));
    return reply.text;
  },
  async listModels() {
    return [];
  },
};

const OPENAI_API = 'https://api.openai.com/v1';
const openai: AiProvider = {
  id: 'openai',
  name: 'ChatGPT',
  company: 'OpenAI',
  defaultModel: 'gpt-6-luna',
  keyUrl: 'https://platform.openai.com/api-keys',
  keyPlaceholder: 'sk-…',
  needsKey: true,
  async complete(key, model, { system, user, schemaName, schema }) {
    const body = await request('OpenAI', `${OPENAI_API}/chat/completions`, { Authorization: `Bearer ${key}` }, {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } },
    });
    const choice = body?.choices?.[0];
    if (choice?.message?.refusal) throw declined(choice.message.refusal);
    if (choice?.finish_reason === 'length') throw new AiError(CUT_OFF);
    return choice?.message?.content ?? '';
  },
  async listModels(key) {
    const body = await request('OpenAI', `${OPENAI_API}/models`, { Authorization: `Bearer ${key}` });
    const ids = asList(body?.data).map((m) => String(m.id));
    return newestFirst(
      ids.filter(
        (id) => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|tts|transcribe|image|search|embedding)/.test(id),
      ),
    );
  },
};

const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
const gemini: AiProvider = {
  id: 'gemini',
  name: 'Gemini',
  company: 'Google',
  defaultModel: 'gemini-3.8-flash',
  keyUrl: 'https://aistudio.google.com/apikey',
  keyPlaceholder: 'Gemini API key',
  needsKey: true,
  async complete(key, model, { system, user, schema }) {
    const url = `${GEMINI_API}/models/${encodeURIComponent(model)}:generateContent`;
    const body = await request('Google', url, { 'x-goog-api-key': key }, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } },
    });
    if (body?.promptFeedback?.blockReason) throw declined(body.promptFeedback.blockReason);
    const candidate = body?.candidates?.[0];
    if (candidate?.finishReason === 'MAX_TOKENS') throw new AiError(CUT_OFF);
    const text = asList(candidate?.content?.parts)
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
    if (!text && candidate?.finishReason && candidate.finishReason !== 'STOP') throw declined(candidate.finishReason);
    return text;
  },
  async listModels(key) {
    const body = await request('Google', `${GEMINI_API}/models?pageSize=1000`, { 'x-goog-api-key': key });
    const ids = asList(body?.models)
      .filter((m) => asList(m.supportedGenerationMethods).includes('generateContent'))
      .map((m) => String(m.name).replace(/^models\//, ''));
    return newestFirst(ids.filter((id) => /^gemini/.test(id) && !/(image|tts|audio|live|embedding|robotics)/.test(id)));
  },
};

const CLAUDE_API = 'https://api.anthropic.com/v1';
const claudeHeaders = (key: string) => ({
  'x-api-key': key,
  'anthropic-version': '2026-10-21',
  // Anthropic refuses browser calls without this. It is safe here because the key is the player's own.
  'anthropic-dangerous-direct-browser-access': 'true',
});
const claude: AiProvider = {
  id: 'claude',
  name: 'Claude',
  company: 'Anthropic',
  defaultModel: 'claude-haiku-5-5',
  keyUrl: 'https://platform.claude.com/settings/keys',
  keyPlaceholder: 'sk-ant-…',
  needsKey: true,
  async complete(key, model, { system, user, schema }) {
    const body = await request('Anthropic', `${CLAUDE_API}/messages`, claudeHeaders(key), {
      model,
      max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { format: { type: 'json_schema', schema } },
    });
    if (body?.stop_reason === 'refusal') throw declined('Claude would not answer this one.');
    if (body?.stop_reason === 'max_tokens') throw new AiError(CUT_OFF);
    return asList(body?.content)
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('');
  },
  async listModels(key) {
    const body = await request('Anthropic', `${CLAUDE_API}/models?limit=1000`, claudeHeaders(key));
    // Already newest first.
    return asList(body?.data).map((m) => String(m.id));
  },
};

export const AI_PROVIDERS: Record<AiProviderId, AiProvider> = { earth, openai, gemini, claude };

/** The services this build can offer: Earth Online AI needs a Supabase project. */
export const AVAILABLE_PROVIDERS = AI_PROVIDER_IDS.filter((id) => id !== 'earth' || cloudEnabled);

export const isProviderId = (v: unknown): v is AiProviderId => (AI_PROVIDER_IDS as readonly unknown[]).includes(v);

export function defaultAiSettings(): AiSettings {
  return {
    provider: DEFAULT_PROVIDER,
    keys: { earth: '', openai: '', gemini: '', claude: '' },
    models: { earth: earth.defaultModel, openai: openai.defaultModel, gemini: gemini.defaultModel, claude: claude.defaultModel },
  };
}

/** The service in use, with the player's key and model for it. */
export function activeAi(ai: AiSettings) {
  return { provider: AI_PROVIDERS[ai.provider], key: ai.keys[ai.provider], model: ai.models[ai.provider] };
}
