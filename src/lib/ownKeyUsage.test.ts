import { describe, expect, it } from 'vitest';
import { ownKeyTier, TIER_RULES } from '../data/tiers';
import { ownKeyStatus, pruneLog } from './ownKeyUsage';

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 2, 12);

describe('own-key limits', () => {
  it('counts requests in the last 7 days only', () => {
    const log = { checkin: [NOW - 8 * DAY, NOW - 3 * DAY], quests: [] };
    expect(ownKeyStatus(log, 'checkin', 2, NOW)).toEqual({ used: 1, limit: 2, left: 1, nextFree: null });
  });

  it('says when the next request frees up once the limit is reached', () => {
    const log = { checkin: [NOW - DAY, NOW - 3 * DAY, NOW - 2 * DAY], quests: [] };
    const s = ownKeyStatus(log, 'checkin', 2, NOW);
    expect(s).toMatchObject({ used: 3, left: 0 });
    // With three counted and room for two, the two oldest must drop out: the second oldest (2 days ago) frees a slot.
    expect(s.nextFree?.getTime()).toBe(NOW - 2 * DAY + 7 * DAY);
  });

  it('ignores malformed and future entries', () => {
    expect(pruneLog({ checkin: ['x', NOW + DAY, NOW - DAY], quests: 'nope' }, NOW)).toEqual({ checkin: [NOW - DAY], quests: [] });
    expect(pruneLog(null, NOW)).toEqual({ checkin: [], quests: [] });
  });

  it('applies Free unless a paid membership is active on this device', () => {
    expect(ownKeyTier(null)).toBe('free');
    expect(ownKeyTier({ tier: 'pro', deviceActive: false })).toBe('free');
    expect(ownKeyTier({ tier: 'pro', deviceActive: true })).toBe('pro');
  });

  it('matches the owner’s rules: Free 2 check-ins and 1 quest suggestion, Pro and Sponsor unlimited', () => {
    expect(TIER_RULES.free.ownKey).toEqual({ checkin: 2, quests: 1 });
    expect(TIER_RULES.pro.ownKey).toEqual({ checkin: null, quests: null });
    expect(TIER_RULES.sponsor.ownKey).toEqual({ checkin: null, quests: null });
    expect(TIER_RULES.developer.ownKey).toEqual({ checkin: null, quests: null });
  });
});
