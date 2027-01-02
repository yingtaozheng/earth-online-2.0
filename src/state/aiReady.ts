// Whether the chosen Game Master can answer right now, for the check-in and quest pages.

import type { OwnKeyKind } from '../data/tiers';
import { activeAi } from '../lib/ai';
import { formatReset } from '../lib/hostedAi';
import { TIER_NAMES } from '../lib/membership';
import type { AiSettings } from '../types';
import { GUEST, useAiUsage } from './aiUsage';
import { useOwnKeyLimit } from './ownKey';
import { useSync } from './sync';
import { t as tr } from '../i18n';

export interface AiReady {
  ready: boolean;
  /** What to tell the player when it isn't, ending where the Settings link goes. */
  hint: string;
  link: string;
  /** Longest notes Earth Online AI takes on this tier, once known; null for the player's own key. */
  maxChars: number | null;
  /** With the player's own key on a tier with a limit: how much is left, in one line. */
  ownKeyNote: string | null;
  /** Where in Settings the link should land: the tier table, or the top. */
  linkTo?: 'tiers';
}

const KIND_WORDS: Record<OwnKeyKind, [string, string]> = {
  checkin: ['check-in', 'check-ins'],
  quests: ['quest suggestion', 'quest suggestions'],
};
const words = (kind: OwnKeyKind, n: number) => tr(KIND_WORDS[kind][n === 1 ? 0 : 1]);

/** The guest tier's default note length (20270101_hosted_ai_guests.sql), shown before the server has answered. */
const GUEST_CHARS = 3000;

export function useAiReady(settings: AiSettings, kind: OwnKeyKind): AiReady {
  const { user } = useSync();
  const hosted = settings.provider === 'earth';
  const usage = useAiUsage(hosted ? (user?.id ?? GUEST) : null);
  const { provider, key } = activeAi(settings);
  const own = useOwnKeyLimit(kind, !hosted);
  if (hosted) {
    // Signed-out players use it as guests; the guest allowance's length limit applies until the first reply says so.
    return { ready: true, hint: '', link: '', maxChars: usage?.chars ?? (user ? null : GUEST_CHARS), ownKeyNote: null };
  }
  if (!key) return { ready: false, hint: tr("{0} isn't connected yet.", { 0: provider.name }), link: tr("Connect it in Settings"), maxChars: null, ownKeyNote: null };
  const s = own.status;
  if (!s) return { ready: true, hint: '', link: '', maxChars: null, ownKeyNote: null };
  const tier = tr(TIER_NAMES[own.tier]);
  if (s.left === 0) {
    const when = s.nextFree ? ` Another frees up on ${formatReset(s.nextFree.toISOString())}.` : '';
    return {
      ready: false,
      hint: tr("You've used all {0} {1} with your own key in the last 7 days on {2}.{3} Pro has no limit with your own key.", { 0: s.limit, 1: words(kind, s.limit), 2: tier, 3: when }),
      link: tr("See the tiers"),
      linkTo: 'tiers',
      maxChars: null,
      ownKeyNote: null,
    };
  }
  return { ready: true, hint: '', link: '', maxChars: null, ownKeyNote: tr("Your own key on {0}: {1} of {2} {3} left in the last 7 days.", { 0: tier, 1: s.left, 2: s.limit, 3: words(kind, s.limit) }) };
}

/** Opens Settings and, for the tier link, scrolls to the tier table once it is on screen. */
export function openAiLink(ai: AiReady, go: (tab: 'settings') => void) {
  go('settings');
  const id = ai.linkTo;
  if (!id) return;
  // The tab changes on the next hashchange; wait (up to ~1 s) until the table is on the page.
  let tries = 0;
  const seek = () => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ block: 'start' });
    else if (++tries < 60) requestAnimationFrame(seek);
  };
  requestAnimationFrame(seek);
}
