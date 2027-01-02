// End-to-end encryption of journals in cloud sync (roadmap §9.2). When a player turns it on, the text of each
// check-in (the week they wrote, the Game Master's summary, the reasons for each change and the follow-up questions)
// is encrypted on the device before upload and decrypted after download. Stats, tasks and the rest stay readable so
// the game works the same; the key never leaves the device, so neither the owner nor Supabase can read journals.
//
// - The key is 20 random bytes, shown to the player as a recovery code: 32 characters of Crockford base32 in groups
//   of four. It is kept on the device (localStorage `earth-online/journal-key`) and never synced or backed up.
// - HKDF-SHA256 turns it into an AES-256-GCM key, an HMAC key and a short key id. The key id is stored in the
//   synced settings (`settings.journalKeyId`), so every device knows the account encrypts and with which key.
// - Each text field is sealed on its own, so the save keeps its shape. The nonce is derived from the text
//   (HMAC, like AES-GCM-SIV): the same text always gives the same ciphertext, which keeps sync from uploading the
//   same save again and again. The only thing that leaks is whether two fields hold the same text.
// - Sealed text looks like `e1:<base64url(nonce ‖ ciphertext)>`.
//
// The device's own save and `state.sync.base` stay in plain text; only what crosses the network is sealed.

import type { CheckIn, CloudSave } from '../types';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O or U
const KEY_BYTES = 20;
const PREFIX = 'e1:';
export const JOURNAL_KEY_STORAGE = 'earth-online/journal-key';

const enc = new TextEncoder();
const dec = new TextDecoder();

export function encodeCode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join('-');
}

/** Reads a recovery code as typed: any case, spaces or dashes, and I/L for 1, O for 0. Null if it isn't one. */
export function decodeCode(code: string): Uint8Array | null {
  const clean = code.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (clean.length !== Math.ceil((KEY_BYTES * 8) / 5) || [...clean].some((c) => !ALPHABET.includes(c))) return null;
  const out = new Uint8Array(KEY_BYTES);
  let bits = 0;
  let value = 0;
  let i = 0;
  for (const c of clean) {
    value = (value << 5) | ALPHABET.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out[i++] = (value >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  return out;
}

export function newRecoveryCode(): string {
  return encodeCode(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
}

export interface JournalKey {
  id: string;
  aes: CryptoKey;
  mac: CryptoKey;
}

/** The working keys for a recovery code. Null if the code isn't one. */
export async function keyFromCode(code: string): Promise<JournalKey | null> {
  const raw = decodeCode(code);
  if (!raw) return null;
  const master = await crypto.subtle.importKey('raw', raw as BufferSource, 'HKDF', false, ['deriveBits']);
  const derive = (info: string) =>
    crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('earth-online/journal/v1'), info: enc.encode(info) }, master, 256);
  const aes = await crypto.subtle.importKey('raw', await derive('aes'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const mac = await crypto.subtle.importKey('raw', await derive('mac'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const id = toHex(new Uint8Array(await crypto.subtle.sign('HMAC', mac, enc.encode('key-id')))).slice(0, 16);
  return { id, aes, mac };
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const isSealed = (v: unknown): v is string => typeof v === 'string' && v.startsWith(PREFIX);

export async function sealText(key: JournalKey, text: string): Promise<string> {
  if (!text || isSealed(text)) return text;
  const data = enc.encode(text);
  const iv = new Uint8Array(await crypto.subtle.sign('HMAC', key.mac, data)).slice(0, 12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key.aes, data));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return PREFIX + toB64(out);
}

/** Throws if the text was sealed with another key or was changed. */
export async function openText(key: JournalKey, text: string): Promise<string> {
  if (!isSealed(text)) return text;
  const bytes = fromB64(text.slice(PREFIX.length));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key.aes, bytes.slice(12));
  return dec.decode(plain);
}

async function mapCheckIn(c: CheckIn, f: (s: string) => Promise<string>): Promise<CheckIn> {
  return {
    ...c,
    schedule: await f(c.schedule),
    summary: await f(c.summary),
    changes: await Promise.all(c.changes.map(async (x) => ({ ...x, reason: await f(x.reason) }))),
    questions: await Promise.all(c.questions.map(async (q) => ({ ...q, question: await f(q.question) }))),
  };
}

/** Whether any journal text in this save is sealed. */
export function hasSealed(save: CloudSave): boolean {
  return save.checkins.some(
    (c) => isSealed(c.schedule) || isSealed(c.summary) || c.changes.some((x) => isSealed(x.reason)) || c.questions.some((q) => isSealed(q.question)),
  );
}

export async function sealSave(save: CloudSave, key: JournalKey): Promise<CloudSave> {
  return { ...save, checkins: await Promise.all(save.checkins.map((c) => mapCheckIn(c, (s) => sealText(key, s)))) };
}

export async function openSave(save: CloudSave, key: JournalKey): Promise<CloudSave> {
  return { ...save, checkins: await Promise.all(save.checkins.map((c) => mapCheckIn(c, (s) => openText(key, s)))) };
}

/** The recovery code kept on this device, if any. */
export function storedCode(): { id: string; code: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(JOURNAL_KEY_STORAGE) ?? 'null');
    return v && typeof v.id === 'string' && typeof v.code === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function storeCode(id: string, code: string) {
  localStorage.setItem(JOURNAL_KEY_STORAGE, JSON.stringify({ id, code }));
}

export function forgetCode() {
  try {
    localStorage.removeItem(JOURNAL_KEY_STORAGE);
  } catch {
    // nothing to forget
  }
}

/** The key for this account's key id, from this device's stored code. */
export async function deviceKey(keyId: string): Promise<JournalKey | null> {
  const stored = storedCode();
  if (!stored || stored.id !== keyId) return null;
  const key = await keyFromCode(stored.code);
  return key && key.id === keyId ? key : null;
}
