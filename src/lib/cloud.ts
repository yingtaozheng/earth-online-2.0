// Everything that talks to Supabase: email-code sign-in and the one row that holds a player's save.

import type { SupabaseClient } from '@supabase/supabase-js';
import { CLOUD, cloudEnabled } from '../data/cloud';
import type { CloudSave } from '../types';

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
/** Loaded on first use, so players who never sign in don't download it. */
function getClient() {
  client ??= import('@supabase/supabase-js')
    .then(({ createClient }) =>
      createClient(CLOUD.url, CLOUD.key, { auth: { storageKey: SESSION_KEY, detectSessionInUrl: false } }),
    )
    .catch((e) => {
      client = null; // let the next attempt load it again
      throw e;
    });
  return client;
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

export async function sendCode(email: string) {
  const { error } = await (await getClient()).auth.signInWithOtp({ email });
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
