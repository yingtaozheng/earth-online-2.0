// The signed-in player's membership, shared by Settings and the player card so the app asks the database once.

import { useEffect, useSyncExternalStore } from 'react';
import { fetchMembership } from '../lib/cloud';
import type { Membership } from '../lib/membership';

let current: { userId: string; membership: Membership | null } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Replaces what the app shows, for example after redeeming a code. */
export function setMembership(userId: string, membership: Membership) {
  current = { userId, membership };
  emit();
}

async function load(userId: string) {
  current = { userId, membership: current?.userId === userId ? current.membership : null };
  const membership = await fetchMembership();
  if (current?.userId === userId) {
    current = { userId, membership };
    emit();
  }
}

/** The membership of `userId` (null while loading, signed out, or when it can't be read). */
export function useMembership(userId: string | null): Membership | null {
  const snapshot = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    if (userId && current?.userId !== userId) void load(userId);
  }, [userId]);
  return userId && snapshot?.userId === userId ? snapshot.membership : null;
}
