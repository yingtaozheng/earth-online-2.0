import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../data/defaults';
import { suggestQuests } from './gameMaster';
import { hostedErrorText, usageLines, type AiUsage } from './hostedAi';

vi.mock('./cloud', () => ({
  callGameMaster: vi.fn(),
  fetchAiUsage: vi.fn(async () => null),
}));
const cloud = await import('./cloud');
afterEach(() => vi.mocked(cloud.callGameMaster).mockReset());

describe('Earth Online AI', () => {
  it('sends quest suggestions as the quests kind, with no key', async () => {
    vi.mocked(cloud.callGameMaster).mockResolvedValue({ ok: true, text: '{"quests":[]}', usage: null });
    const state = createInitialState();
    expect(state.settings.ai.provider).toBe('earth');
    expect(await suggestQuests(state, '2026-10-05')).toEqual([]);
    expect(vi.mocked(cloud.callGameMaster).mock.calls[0][0]).toMatchObject({ kind: 'quests', schemaName: 'quest_suggestions' });
  });

  it('turns refusals into plain words', async () => {
    vi.mocked(cloud.callGameMaster).mockResolvedValue({ ok: false, error: 'limit', kind: 'quests', limit: 1, tier: 'free', resetAt: '2027-01-07T10:00:00Z' });
    await expect(suggestQuests(createInitialState(), '2026-10-05')).rejects.toThrow(/used all 1 quest suggestion in the last 7 days on Free/);
    for (const error of ['sign_in', 'too_soon', 'busy', 'too_long', 'cost', 'ip', 'site_paused', 'disabled', 'blocked', 'cut_off', 'declined', 'upstream', 'not_configured']) {
      expect(hostedErrorText({ error })).not.toMatch(/couldn't answer \(/);
    }
    expect(hostedErrorText({ error: 'too_long', tier: 'beta', chars: 10000 })).toMatch(/Beta Tester: keep them under 10,000 characters/);
  });

  it('describes the allowance', () => {
    const u = { used: { checkin: 1, quests: 0, rules: 0 }, limits: { checkin: 10, quests: 5, rules: 50 } } as AiUsage;
    expect(usageLines(u)).toEqual(['Check-ins: 1 of 10 in the last 7 days', 'Quest suggestions: 0 of 5 in the last 7 days']);
  });
});
