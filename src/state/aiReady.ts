// Whether the chosen Game Master can answer right now, for the check-in and quest pages.

import { activeAi } from '../lib/ai';
import type { AiSettings } from '../types';
import { GUEST, useAiUsage } from './aiUsage';
import { useSync } from './sync';

export interface AiReady {
  ready: boolean;
  /** What to tell the player when it isn't, ending where the Settings link goes. */
  hint: string;
  link: string;
  /** Longest notes Earth Online AI takes on this tier, once known; null for the player's own key. */
  maxChars: number | null;
}

/** The guest tier's default note length (20270101_hosted_ai_guests.sql), shown before the server has answered. */
const GUEST_CHARS = 3000;

export function useAiReady(settings: AiSettings): AiReady {
  const { user } = useSync();
  const hosted = settings.provider === 'earth';
  const usage = useAiUsage(hosted ? (user?.id ?? GUEST) : null);
  const { provider, key } = activeAi(settings);
  if (hosted) {
    // Signed-out players use it as guests; the guest allowance's length limit applies until the first reply says so.
    return { ready: true, hint: '', link: '', maxChars: usage?.chars ?? (user ? null : GUEST_CHARS) };
  }
  return { ready: Boolean(key), hint: `${provider.name} isn't connected yet.`, link: 'Connect it in Settings', maxChars: null };
}
