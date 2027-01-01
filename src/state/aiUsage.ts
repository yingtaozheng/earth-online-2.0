// The signed-in player's Earth Online AI allowance, shared by Settings and the check-in page. Replies from the
// hosted Game Master carry a fresh copy, so the counts update without another request.

import { useEffect, useSyncExternalStore } from 'react';
import { fetchAiUsage } from '../lib/cloud';
import type { AiUsage } from '../lib/hostedAi';

let current: { userId: string; usage: AiUsage | null } | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Stores a fresh copy for whoever is signed in (the reply only comes back for them). */
export function setAiUsage(usage: AiUsage | null) {
  if (!usage || !current) return;
  current = { userId: current.userId, usage };
  listeners.forEach((l) => l());
}

async function load(userId: string) {
  current = { userId, usage: current?.userId === userId ? current.usage : null };
  const usage = await fetchAiUsage();
  if (current?.userId === userId) {
    current = { userId, usage };
    listeners.forEach((l) => l());
  }
}

export function useAiUsage(userId: string | null): AiUsage | null {
  const snapshot = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    if (userId && current?.userId !== userId) void load(userId);
  }, [userId]);
  return userId && snapshot?.userId === userId ? snapshot.usage : null;
}
