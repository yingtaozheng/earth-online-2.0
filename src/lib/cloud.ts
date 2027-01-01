// Everything that talks to Supabase: email sign-in (link or code), the one row that holds a player's save, the
// player number and the membership.

import type { SupabaseClient } from '@supabase/supabase-js';
import { CLOUD, cloudEnabled } from '../data/cloud';
import type { CloudSave } from '../types';
import { deviceId, deviceLabel } from './device';
import type { AiKind, AiUsage, HostedError } from './hostedAi';
import type { Membership } from './membership';
import type { PlayerProfile } from './player';

const SESSION_KEY = 'earth-online/auth';

export interface CloudUser {
  id: string;
  email: string;
}
export interface CloudRow {
  data: CloudSave;
  version: number;
}

let client: Promise<SupabaseClient> | null = null;
/** Loaded on first use, so players who never sign in don't download it. The admin console shares it (and the session). */
export function getClient() {
  client ??= import('@supabase/supabase-js')
    .then(({ createClient }) =>
      createClient(CLOUD.url, CLOUD.key, {
        // Sign-in links come back with the session in the address (#access_token=…), which the library reads and clears.
        auth: { storageKey: SESSION_KEY, flowType: 'implicit', detectSessionInUrl: (_url, params) => isSignInReturn(params) },
      }),
    )
    .catch((e) => {
      client = null; // let the next attempt load it again
      throw e;
    });
  return client;
}

const isSignInReturn = (params: Record<string, string>) =>
  Boolean(params.access_token || params.error_description || params.error_code);

/** The address after a sign-in link: a new session, a failed link, or neither (an ordinary tab like #settings). */
export function signInReturn(href: string): 'session' | 'error' | null {
  const url = new URL(href);
  const params: Record<string, string> = Object.fromEntries(new URLSearchParams(url.hash.slice(1)));
  url.searchParams.forEach((value, key) => (params[key] = value));
  if (!isSignInReturn(params)) return null;
  return params.access_token ? 'session' : 'error';
}

/**
 * Finishes a sign-in link the page was opened with. Resolves to an explanation if the
 * link did not work. The address loses the sign-in details either way.
 */
export async function finishLinkSignIn(): Promise<string | null> {
  const { error } = await (await getClient()).auth.initialize();
  // On success the library already cleared the address; on failure the error details are still in it.
  if (signInReturn(location.href)) history.replaceState(history.state, '', location.pathname + location.search);
  if (!error) return null;
  return /expired|invalid/i.test(error.message)
    ? 'That sign-in link has expired or was already used. Ask for a new one below.'
    : `Sign-in failed: ${error.message}`;
}

/** Whether this device was signed in, without loading the library to find out. */
export function mayHaveSession() {
  try {
    return cloudEnabled && localStorage.getItem(SESSION_KEY) !== null;
  } catch {
    return false;
  }
}

const toUser = (u: { id: string; email?: string } | null | undefined): CloudUser | null =>
  u ? { id: u.id, email: u.email ?? '' } : null;

/** Calls back with the signed-in player, now and whenever that changes. Returns a function that stops it. */
export async function watchUser(callback: (user: CloudUser | null) => void) {
  const { data } = (await getClient()).auth.onAuthStateChange((_event, session) => callback(toUser(session?.user)));
  return () => data.subscription.unsubscribe();
}

/** Emails a sign-in link (and a code, if the project's email templates include one) that leads back to this page. */
export async function sendCode(email: string) {
  const emailRedirectTo = location.origin + location.pathname;
  const { error } = await (await getClient()).auth.signInWithOtp({ email, options: { emailRedirectTo } });
  if (error?.status === 429 && /email rate limit/i.test(error.message)) {
    // Supabase limits sign-in emails per hour for the whole project, not per player (30 an hour with custom SMTP,
    // changeable in Authentication → Rate Limits).
    throw new Error(
      'Too many sign-in emails were sent in the last hour, so try again a little later. ' +
        'Once signed in, a device stays signed in; there is no need to sign out.',
    );
  }
  if (error) throw error;
}

export async function verifyCode(email: string, token: string) {
  const { error } = await (await getClient()).auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
}

export async function signOut() {
  try {
    await (await getClient()).auth.signOut({ scope: 'local' });
  } finally {
    // The library keeps the session when it cannot reach the server; signing out must work offline too.
    localStorage.removeItem(SESSION_KEY);
  }
}

export async function pullSave(userId: string): Promise<CloudRow | null> {
  const { data, error } = await (await getClient())
    .from('saves')
    .select('data, version')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data as CloudRow | null;
}

/**
 * Writes on top of `version` (null when there is no cloud save yet). Returns
 * the new version, or null if another device got there first.
 */
export async function pushSave(userId: string, save: CloudSave, version: number | null): Promise<number | null> {
  const saves = (await getClient()).from('saves');
  if (version === null) {
    const { error } = await saves.insert({ user_id: userId, data: save, version: 1 });
    if (error?.code === '23505') return null; // the row exists after all
    if (error) throw error;
    return 1;
  }
  const { data, error } = await saves
    .update({ data: save, version: version + 1, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('version', version)
    .select('version');
  if (error) throw error;
  return data.length ? version + 1 : null;
}

/**
 * This account's player number, or null when it has none yet (email not confirmed, or the database does not have
 * the profiles table). Never throws: the card is a bonus, and sync must not depend on it.
 */
export async function fetchProfile(userId: string): Promise<PlayerProfile | null> {
  try {
    const { data, error } = await (await getClient())
      .from('profiles')
      .select('player_no, created_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (error || !data) return null;
    return { playerNo: Number(data.player_no), since: String(data.created_at) };
  } catch {
    return null;
  }
}

/**
 * This account's membership, listing this device under it. Null when it can't be read (offline, or the database does
 * not have the memberships migration yet). Never throws, like fetchProfile.
 */
export async function fetchMembership(): Promise<Membership | null> {
  try {
    const { data, error } = await (await getClient()).rpc('my_membership', { device: deviceId(), label: deviceLabel(navigator.userAgent) });
    return error || !data ? null : (data as Membership);
  } catch {
    return null;
  }
}

export type MembershipResult = { ok: true; membership: Membership } | { ok: false; error: string; retryAt?: string };

/** Redeems a license key. Refusals (wrong code, too many tries…) come back as `{ ok: false }`; other failures throw. */
export async function redeemLicenseKey(code: string): Promise<MembershipResult> {
  const { data, error } = await (await getClient()).rpc('redeem_license_key', { code, device: deviceId() });
  if (error) throw error;
  return data as MembershipResult;
}

/** Removes one of this account's devices. Refused (`error: 'wait'`) within 30 days of removing a counted one. */
export async function removeMyDevice(id: number): Promise<MembershipResult> {
  const { data, error } = await (await getClient()).rpc('remove_my_device', { device_id: id, device: deviceId() });
  if (error) throw error;
  return data as MembershipResult;
}

/** This account's Earth Online AI allowance and use. Null when it can't be read. Never throws. */
export async function fetchAiUsage(): Promise<AiUsage | null> {
  try {
    const { data, error } = await (await getClient()).rpc('my_ai_usage', { device: deviceId() });
    return error || !data ? null : (data as AiUsage);
  } catch {
    return null;
  }
}

export type GameMasterReply = { ok: true; text: string; usage: AiUsage | null } | ({ ok: false; usage?: AiUsage | null } & HostedError);

/** Asks the hosted Game Master (supabase/functions/game-master) as the signed-in player. */
export async function callGameMaster(body: { kind: AiKind; system: string; user: string; schemaName: string; schema: object }): Promise<GameMasterReply> {
  const { data } = await (await getClient()).auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: 'sign_in' };
  let res: Response;
  try {
    res = await fetch(`${CLOUD.url}/functions/v1/game-master`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CLOUD.key, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...body, device: deviceId() }),
    });
  } catch {
    return { ok: false, error: 'offline' };
  }
  const json = await res.json().catch(() => null);
  if (res.ok && typeof json?.text === 'string') return { ok: true, text: json.text, usage: json.usage ?? null };
  return { ok: false, ...(json ?? {}), error: json?.error ?? `http_${res.status}` };
}
