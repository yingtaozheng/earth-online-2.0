// Earth Online AI: the hosted Game Master (supabase/functions/game-master). No key: the owner pays, within the
// limits of the player's tier (20270101_hosted_ai.sql). This file turns the server's answers into player-facing text.

import { formatDay } from './membership';
import { TIER_NAMES, type Tier } from './membership';
import { t as tr, dateLocale } from '../i18n';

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
  new Date(iso).toLocaleString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const MODEL_NAMES: Record<string, string> = { luna: 'GPT-6 Luna', terra: 'GPT-6.1 Terra' };

const KIND_NAMES: Record<AiKind, [string, string]> = {
  checkin: ['check-in', 'check-ins'],
  quests: ['quest suggestion', 'quest suggestions'],
  rules: ['rule reading', 'rule readings'],
};
export const kindName = (kind: AiKind, n: number) => tr(KIND_NAMES[kind][n === 1 ? 0 : 1]);

const ownKey = () => tr('You can use your own API key meanwhile (Settings → Game Master AI).');

export function hostedErrorText(e: HostedError): string {
  const tier = e.tier ? tr(AI_TIER_NAMES[e.tier]) : tr("your tier");
  const guest = e.tier === 'guest' ? tr(" Sign in (Settings → Sync between devices) for a bigger free allowance.") : '';
  switch (e.error) {
    case 'sign_in':
      return tr("Earth Online AI could not start a guest session. Sign in under Settings → Sync between devices, or pick your own AI service.");
    case 'limit': {
      const kind = e.kind ?? 'checkin';
      const period = kind === 'rules' ? tr("this month") : tr("in the last 7 days");
      const when = e.resetAt ? tr(" Another frees up on {0}.", { 0: kind === 'rules' ? formatDay(e.resetAt) : formatReset(e.resetAt) }) : '';
      const device = e.deviceWaiting ? tr(" (This device is on Free because your membership is in use on your other devices.)") : '';
      return tr("You've used all {0} {1} {2} on {3}.{4}{5}{6} {7}", { 0: e.limit, 1: kindName(kind, e.limit ?? 2), 2: period, 3: tier, 4: when, 5: device, 6: guest, 7: ownKey() });
    }
    case 'too_soon':
      return tr("One moment: wait a few seconds before asking the Game Master again.");
    case 'busy':
      return tr("The Game Master is still answering your last request. Try again in a moment.");
    case 'too_long':
      return tr("Your notes are too long for Earth Online AI on {0}: keep them under {1} characters, or use your own API key.", { 0: tier, 1: e.chars?.toLocaleString() ?? 'the limit' });
    case 'cost':
      return tr("You've reached this month's Earth Online AI allowance on {0}.{1}{2} {3}", { 0: tier, 1: e.resetAt ? tr(' It resets on {0}.', { 0: formatDay(e.resetAt) }) : '', 2: guest, 3: ownKey() });
    case 'ip':
      return tr("Too many Earth Online AI requests from this network today. Try again tomorrow. {0}", { 0: ownKey() });
    case 'site_paused':
      return tr("Earth Online AI is paused for the rest of today (UTC) because it hit its daily budget. {0}", { 0: ownKey() });
    case 'disabled':
      return tr("Earth Online AI is switched off at the moment. {0}", { 0: ownKey() });
    case 'blocked':
      return tr("Earth Online AI is turned off for this account. Write to support@earthlog.online if that seems wrong.");
    case 'cut_off':
      return tr("The reply was cut off before it was finished. Try again, with shorter notes if it keeps happening.");
    case 'declined':
      return tr("The Game Master declined: {0}", { 0: e.message ?? 'no reason given' });
    case 'upstream':
      return tr("OpenAI couldn't answer just now{0}. Try again in a minute.", { 0: e.message ? ` (${e.message})` : '' });
    case 'not_configured':
      return tr("Earth Online AI isn't set up yet. {0}", { 0: ownKey() });
    default:
      return tr("Earth Online AI couldn't answer ({0}). Try again in a minute.", { 0: e.error });
  }
}

/** "Check-ins 1 of 10 · quest suggestions 0 of 5" for Settings. */
export function usageLines(u: AiUsage): string[] {
  return (['checkin', 'quests'] as const).map((k) => tr("{0}{1}: {2} of {3} in the last 7 days", { 0: kindName(k, 2)[0].toUpperCase(), 1: kindName(k, 2).slice(1), 2: u.used[k], 3: u.limits[k] }));
}
