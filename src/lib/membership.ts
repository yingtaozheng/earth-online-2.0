import { t as tr, dateLocale } from '../i18n';
// Memberships (supabase/migrations/20261231_memberships.sql): a tier per account, from license keys or the admin.
// The database decides everything; this file only describes it to the player. Nothing is unlocked by a tier yet:
// the hosted Game Master and its limits (roadmap phase 4) will read it.

export const TIERS = ['free', 'beta', 'pro', 'sponsor', 'developer'] as const;
export type Tier = (typeof TIERS)[number];

/** The tiers offered to players (Settings → Tiers, terms). Developer is granted only by the admin, and only its holder
 *  sees its name (owner's decision, 2027-01-02). */
export const PUBLIC_TIERS = ['free', 'beta', 'pro', 'sponsor'] as const satisfies readonly Tier[];

export interface MembershipDevice {
  id: number;
  label: string;
  firstSeen: string;
  lastSeen: string;
  thisDevice: boolean;
  /** Counted towards the tier's device limit (the first `maxDevices` by first use). */
  active: boolean;
}

export interface Membership {
  tier: Tier;
  source: 'redeem' | 'admin' | 'payment' | null;
  /** null: permanent (or Free). */
  endsAt: string | null;
  /** null for Free, which has no device limit. */
  maxDevices: number | null;
  /** Whether the tier applies on this device. */
  deviceActive: boolean;
  /** When the player may remove a counted device again, if they removed one in the last 30 days. */
  nextUnbindAt: string | null;
  devices: MembershipDevice[];
}

export const TIER_NAMES: Record<Tier, string> = { free: 'Free', beta: 'Beta Tester', pro: 'Pro', sponsor: 'Sponsor', developer: 'Developer' };

/** The line on the player card (roadmap §7). Free shows none. */
export const PASS_TITLES: Record<Tier, string | null> = {
  free: null,
  beta: 'Beta Tester Pass',
  pro: 'Pro Pass',
  sponsor: 'Lifetime Earth Pass',
  developer: 'Developer Pass',
};

/** The tier that applies here: a paid tier waiting for a device place counts as Free on this device. */
export const tierHere = (m: Membership | null): Tier => (m && m.deviceActive ? m.tier : 'free');

export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_RE = new RegExp(`^EARTH[${CODE_ALPHABET}]{12}$`);

/** Formats what the player types as EARTH-XXXX-XXXX-XXXX, so far as it goes. */
export function formatCodeInput(raw: string): string {
  let s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.startsWith('EARTH')) s = s.slice(5);
  else if ('EARTH'.startsWith(s)) return s; // still typing the prefix
  s = s.slice(0, 12);
  const groups = s.match(/.{1,4}/g) ?? [];
  return ['EARTH', ...groups].join('-');
}

/** Whether a typed code has the right shape (the database checks it properly). */
export const looksLikeCode = (raw: string) => CODE_RE.test(raw.toUpperCase().replace(/[^A-Z0-9]/g, ''));

const day = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
const time = (iso: string) => new Date(iso).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });

export const formatDay = day;

/** "until 30 Jan 2027" or "permanent". */
export const endsText = (m: Membership) => (m.endsAt ? tr('until {0}', { 0: day(m.endsAt) }) : tr('permanent'));

export type RedeemError = 'email' | 'locked' | 'invalid' | 'used' | 'expired' | 'revoked' | 'already';

export function redeemErrorText(error: RedeemError | string, retryAt?: string): string {
  switch (error) {
    case 'email':
      return tr("Confirm your email first: sign in with the link or code we emailed you.");
    case 'locked':
      return tr("Too many wrong codes. Try again after {0}.", { 0: retryAt ? time(retryAt) : '15 minutes' });
    case 'invalid':
      return tr("That code doesn't exist. Check it for typos.");
    case 'used':
      return tr("That code has already been used.");
    case 'expired':
      return tr("That code has expired.");
    case 'revoked':
      return tr("That code has been withdrawn.");
    case 'already':
      return tr("You already redeemed this code.");
    default:
      return tr("Could not redeem the code: {0}", { 0: error });
  }
}

export const removeWaitText = (retryAt: string) => tr("You can remove a counted device again on {0}.", { 0: day(retryAt) });
