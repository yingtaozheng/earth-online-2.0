// What each tier gets: the one place the tier rules are written down. The app enforces the own-key limits from here,
// and Settings → Tiers shows this table to players (components/TierTable.tsx).
//
// Earth Online AI numbers are the defaults: the server's ai_settings (admin console → Earth Online AI) decides what
// actually applies, so when they change there, change them here too (docs/ADMIN.md says so). The own-key limits are
// enforced only here, on the device: those requests go straight from the browser to the player's AI company and
// cost the owner nothing, so they exist to make paying for a tier worthwhile, not to protect money.

import type { Tier } from '../lib/membership';

/** What the own-key limits count. Rule readings have no own-key limit yet (the app doesn't ask for them). */
export type OwnKeyKind = 'checkin' | 'quests';

/** Limits count over the last 7 days, like Earth Online AI's weekly counts. */
export const OWN_KEY_WINDOW_DAYS = 7;

export interface TierRules {
  /** How a player gets the tier. */
  howToGet: string;
  /** Earth Online AI allowance (defaults; see above). */
  earth: { checkin: number; quests: number; rules: number; chars: number; model: string };
  /** Own API key, per 7 days. null: no limit. */
  ownKey: Record<OwnKeyKind, number | null>;
}

export const TIER_RULES: Record<Tier, TierRules> = {
  free: {
    howToGet: 'Everyone',
    earth: { checkin: 2, quests: 1, rules: 10, chars: 3000, model: 'GPT-6 Luna' },
    ownKey: { checkin: 2, quests: 1 },
  },
  beta: {
    howToGet: 'License key',
    earth: { checkin: 10, quests: 5, rules: 50, chars: 10000, model: 'GPT-6 Luna' },
    ownKey: { checkin: 10, quests: 5 },
  },
  pro: {
    howToGet: 'Subscription (coming later)',
    earth: { checkin: 20, quests: 10, rules: 100, chars: 10000, model: 'GPT-6.1 Terra' },
    ownKey: { checkin: null, quests: null },
  },
  sponsor: {
    howToGet: 'Contact us: support@earthlog.online',
    earth: { checkin: 50, quests: 25, rules: 200, chars: 20000, model: 'Any' },
    ownKey: { checkin: null, quests: null },
  },
  // Not offered to players (not in PUBLIC_TIERS): the admin grants it. Starts with Sponsor's numbers.
  developer: {
    howToGet: 'Given by the team',
    earth: { checkin: 50, quests: 25, rules: 200, chars: 20000, model: 'Any' },
    ownKey: { checkin: null, quests: null },
  },
};

/** Players who haven't signed in: Earth Online AI as a guest; with their own key they count as Free. */
export const GUEST_EARTH = { checkin: 1, quests: 1, rules: 3, chars: 3000, model: 'GPT-6 Luna' };

/**
 * The tier whose own-key limits apply: Free when signed out, when the membership can't be read, or when a paid
 * membership is in use on the player's other devices (as for Earth Online AI).
 */
export function ownKeyTier(membership: { tier: Tier; deviceActive: boolean } | null): Tier {
  return membership && membership.deviceActive ? membership.tier : 'free';
}
