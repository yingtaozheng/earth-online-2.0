import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../data/defaults';
import { AI_PROVIDER_IDS } from '../types';
import { AI_PROVIDERS, activeAi } from './ai';
import { suggestQuests } from './gameMaster';
import { normalizeState, toBackup } from './save';

const PROMPT = { system: 'sys', user: 'usr', schemaName: 'thing', schema: { type: 'object' }, kind: 'checkin' as const };

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}
afterEach(() => vi.unstubAllGlobals());

describe('AI services', () => {
  it('reads the reply text from each service’s own format', async () => {
    const replies = {
      openai: { choices: [{ message: { content: '{"a":1}' } }] },
      gemini: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'hmm', thought: true }, { text: '{"a":1}' }] } }] },
      claude: { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: '{"a":1}' }] },
    };
    for (const id of ['openai', 'gemini', 'claude'] as const) {
      const fetched = mockFetch(200, replies[id]);
      expect(await AI_PROVIDERS[id].complete('KEY', 'some-model', PROMPT)).toBe('{"a":1}');
      const [url, init] = fetched.mock.calls[0];
      expect(url).not.toContain('KEY'); // keys travel in headers, never in the address
      expect(JSON.stringify(init!.headers)).toContain('KEY');
      expect(String(init!.body)).toContain('{"type":"object"}');
    }
  });

  it('explains rejected keys, refusals and cut-off replies', async () => {
    mockFetch(400, { error: { message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } });
    await expect(AI_PROVIDERS.gemini.listModels('x')).rejects.toThrow('Google rejected your API key');
    mockFetch(401, { error: { message: 'invalid x-api-key' } });
    await expect(AI_PROVIDERS.claude.listModels('x')).rejects.toThrow('Anthropic rejected your API key');
    mockFetch(200, { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"a":' }] });
    await expect(AI_PROVIDERS.claude.complete('x', 'm', PROMPT)).rejects.toThrow('cut off');
    mockFetch(200, { promptFeedback: { blockReason: 'SAFETY' } });
    await expect(AI_PROVIDERS.gemini.complete('x', 'm', PROMPT)).rejects.toThrow('declined');
  });

  it('says to pick another model when the service has none by that name', async () => {
    mockFetch(404, { error: { message: 'The model `gpt-5-mini` does not exist or you do not have access to it.', code: 'model_not_found' } });
    await expect(AI_PROVIDERS.openai.complete('k', 'gpt-5-mini', PROMPT)).rejects.toThrow('Pick another model in Settings');
    mockFetch(404, { error: { code: 404, message: 'models/gemini-0 is not found for API version v1beta', status: 'NOT_FOUND' } });
    await expect(AI_PROVIDERS.gemini.complete('k', 'gemini-0', PROMPT)).rejects.toThrow('Pick another model in Settings');
    mockFetch(404, { type: 'error', error: { type: 'not_found_error', message: 'model: claude-0' } });
    await expect(AI_PROVIDERS.claude.complete('k', 'claude-0', PROMPT)).rejects.toThrow('Pick another model in Settings');
  });

  it('sends the Game Master to the chosen service', async () => {
    const state = createInitialState();
    state.settings.ai.provider = 'claude';
    await expect(suggestQuests(state, '2026-10-05')).rejects.toThrow('Connect Claude in Settings first');
    state.settings.ai.keys.claude = 'k';
    const fetched = mockFetch(200, { content: [{ type: 'text', text: '{"quests":[]}' }] });
    expect(await suggestQuests(state, '2026-10-05')).toEqual([]);
    expect(fetched.mock.calls[0][0]).toContain('api.anthropic.com');
  });
});

describe('AI settings in saves', () => {
  it('starts on Earth Online AI and carries over the key and model of older saves', () => {
    expect(activeAi(createInitialState().settings.ai).provider.id).toBe('earth');
    const state = normalizeState({ version: 1, settings: { openaiApiKey: 'sk-old', model: 'gpt-custom' } });
    expect(activeAi(state.settings.ai)).toMatchObject({ key: 'sk-old', model: 'gpt-custom' });
    expect(state.settings).not.toHaveProperty('openaiApiKey');
  });

  it('moves saves on a shut-down model to the current default, and keeps other choices', () => {
    const old = normalizeState({ version: 1, settings: { openaiApiKey: 'sk-old', model: 'gpt-5-mini' } });
    expect(old.settings.ai.models.openai).toBe('gpt-6-luna');
    const chosen = normalizeState({ version: 1, settings: { ai: { provider: 'openai', models: { openai: 'gpt-6.1-terra' } } } });
    expect(chosen.settings.ai.models.openai).toBe('gpt-6.1-terra');
  });

  it('moves a save whose chosen service has no key to Earth Online AI, and keeps one that has a key', () => {
    const keyless = normalizeState({ version: 1, settings: { ai: { provider: 'gemini', keys: { gemini: '' } } } });
    expect(keyless.settings.ai.provider).toBe('earth');
    const keyed = normalizeState({ version: 1, settings: { ai: { provider: 'gemini', keys: { gemini: 'g-key' } } } });
    expect(keyed.settings.ai.provider).toBe('gemini');
  });

  it('leaves every key out of backups', () => {
    const state = createInitialState();
    for (const id of AI_PROVIDER_IDS) state.settings.ai.keys[id] = `SECRET-${id}`;
    expect(JSON.stringify(toBackup(state))).not.toContain('SECRET');
  });
});
