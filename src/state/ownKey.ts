// The own-key limit that applies to this player right now (data/tiers.ts), for the check-in and quest pages.

import { useSyncExternalStore } from 'react';
import { cloudEnabled } from '../data/cloud';
import { ownKeyTier, TIER_RULES, type OwnKeyKind } from '../data/tiers';
import type { Tier } from '../lib/membership';
import { ownKeyStatus, readOwnKeyLog, subscribeOwnKeyLog, type OwnKeyStatus } from '../lib/ownKeyUsage';
import { useMembership } from './membership';
import { useSync } from './sync';

// A fresh string whenever the log changes, so the snapshot stays stable between changes.
let version = 0;
const subscribe = (l: () => void) =>
  subscribeOwnKeyLog(() => {
    version++;
    l();
  });

/** The tier and, when it has a limit, where the player stands. null status: no limit (or no tiers in this build). */
export function useOwnKeyLimit(kind: OwnKeyKind, enabled: boolean): { tier: Tier; status: OwnKeyStatus | null } {
  const { user } = useSync();
  const membership = useMembership(cloudEnabled && enabled ? (user?.id ?? null) : null);
  useSyncExternalStore(subscribe, () => version);
  const tier = ownKeyTier(membership);
  const limit = TIER_RULES[tier].ownKey[kind];
  // Builds without Supabase have no tiers and no way to upgrade, so nothing is limited there.
  if (!cloudEnabled || !enabled || limit === null) return { tier, status: null };
  return { tier, status: ownKeyStatus(readOwnKeyLog(), kind, limit, Date.now()) };
}
