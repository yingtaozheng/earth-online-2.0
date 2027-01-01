// Earth Online AI: the hosted Game Master (supabase/functions/game-master). No key: the owner pays, within the
// limits of the player's tier (20270101_hosted_ai.sql). This file turns the server's answers into player-facing text.

import { formatDay } from './membership';
import { TIER_NAMES, type Tier } from './membership';

export type AiKind = 'checkin' | 'quests' | 'rules';

/** What Settings shows, from my_ai_usage (and returned with every reply). */
/** The allowance an account gets: its membership tier, or "guest" for a player who hasn't signed in. */
export type AiTier = Tier | 'guest';
export const AI_TIER_NAMES: Record<AiTier, string> = { guest: 'Guest', ...TIER_NAMES };

export interface AiUsage {
  tier: AiTier;
  deviceWaiting: boolean;
  enabled: boolean;
  sitePaused: boolean;
  blocked: boolean;
  /** "luna" or "terra". */
  model: string;
  costCapReached: boolean;
  /** Longest weekly notes this tier takes. */
  chars: number;
  limits: Record<AiKind, number>;
  used: Record<AiKind, number>;
  nextFree: Record<AiKind, string | null>;
}

/** A refusal or failure from the server function. */
export interface HostedError {
  error: string;
  message?: string;
  kind?: AiKind;
  limit?: number;
  tier?: AiTier;
  chars?: number;
  resetAt?: string;
  retryAt?: string;
  deviceWaiting?: boolean;
}

/** "Thu 7 Jan, 10:00": when an allowance frees up. */
export const formatReset = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const MODEL_NAMES: Record<string, string> = { luna: 'GPT-6 Luna', terra: 'GPT-6.1 Terra' };

const KIND_NAMES: Record<AiKind, [string, string]> = {
  checkin: ['check-in', 'check-ins'],
  quests: ['quest suggestion', 'quest suggestions'],
  rules: ['rule reading', 'rule readings'],
};
export const kindName = (kind: AiKind, n: number) => KIND_NAMES[kind][n === 1 ? 0 : 1];

const OWN_KEY = 'You can use your own API key meanwhile (Settings → Game Master AI).';

export function hostedErrorText(e: HostedError): string {
  const tier = e.tier ? AI_TIER_NAMES[e.tier] : 'your tier';
  const guest = e.tier === 'guest' ? ' Sign in (Settings → Sync between devices) for a bigger free allowance.' : '';
  switch (e.error) {
    case 'sign_in':
      return 'Earth Online AI could not start a guest session. Sign in under Settings → Sync between devices, or pick your own AI service.';
    case 'limit': {
      const kind = e.kind ?? 'checkin';
      const period = kind === 'rules' ? 'this month' : 'in the last 7 days';
      const when = e.resetAt ? ` Another frees up on ${kind === 'rules' ? formatDay(e.resetAt) : formatReset(e.resetAt)}.` : '';
      const device = e.deviceWaiting ? ' (This device is on Free because your membership is in use on your other devices.)' : '';
      return `You've used all ${e.limit} ${kindName(kind, e.limit ?? 2)} ${period} on ${tier}.${when}${device}${guest} ${OWN_KEY}`;
    }
    case 'too_soon':
      return 'One moment: wait a few seconds before asking the Game Master again.';
    case 'busy':
      return 'The Game Master is still answering your last request. Try again in a moment.';
    case 'too_long':
      return `Your notes are too long for Earth Online AI on ${tier}: keep them under ${e.chars?.toLocaleString() ?? 'the limit'} characters, or use your own API key.`;
    case 'cost':
      return `You've reached this month's Earth Online AI allowance on ${tier}.${e.resetAt ? ` It resets on ${formatDay(e.resetAt)}.` : ''}${guest} ${OWN_KEY}`;
    case 'ip':
      return `Too many Earth Online AI requests from this network today. Try again tomorrow. ${OWN_KEY}`;
    case 'site_paused':
      return `Earth Online AI is paused for the rest of today (UTC) because it hit its daily budget. ${OWN_KEY}`;
    case 'disabled':
      return `Earth Online AI is switched off at the moment. ${OWN_KEY}`;
    case 'blocked':
      return 'Earth Online AI is turned off for this account. Write to support@earthlog.online if that seems wrong.';
    case 'cut_off':
      return 'The reply was cut off before it was finished. Try again, with shorter notes if it keeps happening.';
    case 'declined':
      return `The Game Master declined: ${e.message ?? 'no reason given'}`;
    case 'upstream':
      return `OpenAI couldn't answer just now${e.message ? ` (${e.message})` : ''}. Try again in a minute.`;
    case 'not_configured':
      return `Earth Online AI isn't set up yet. ${OWN_KEY}`;
    default:
      return `Earth Online AI couldn't answer (${e.error}). Try again in a minute.`;
  }
}

/** "Check-ins 1 of 10 · quest suggestions 0 of 5" for Settings. */
export function usageLines(u: AiUsage): string[] {
  return (['checkin', 'quests'] as const).map((k) => `${kindName(k, 2)[0].toUpperCase()}${kindName(k, 2).slice(1)}: ${u.used[k]} of ${u.limits[k]} in the last 7 days`);
}
