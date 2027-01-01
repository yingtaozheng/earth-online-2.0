// Whether the chosen Game Master can answer right now, for the check-in and quest pages.

import { activeAi } from '../lib/ai';
import type { AiSettings } from '../types';
import { useAiUsage } from './aiUsage';
import { useSync } from './sync';

export interface AiReady {
  ready: boolean;
  /** What to tell the player when it isn't, ending where the Settings link goes. */
  hint: string;
  link: string;
  /** Longest notes Earth Online AI takes on this tier, once known; null for the player's own key. */
  maxChars: number | null;
}

export function useAiReady(settings: AiSettings): AiReady {
  const { user } = useSync();
  const hosted = settings.provider === 'earth';
  const usage = useAiUsage(hosted ? (user?.id ?? null) : null);
  const { provider, key } = activeAi(settings);
  if (hosted) {
    return { ready: Boolean(user), hint: 'Earth Online AI is free once you sign in.', link: 'Sign in in Settings', maxChars: usage?.chars ?? null };
  }
  return { ready: Boolean(key), hint: `${provider.name} isn't connected yet.`, link: 'Connect it in Settings', maxChars: null };
}
