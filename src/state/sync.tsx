// Keeps this device's save and the player's cloud save in step.
//
// The game always reads and writes the local save, so it works the same
// offline. This provider pulls when the app opens or comes back to the front,
// and pushes shortly after every change. All merging happens in the reducer.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cloudEnabled } from '../data/cloud';
import * as cloud from '../lib/cloud';
import type { CloudRow, CloudUser } from '../lib/cloud';
import { deviceKey, forgetCode, hasSealed, keyFromCode, openSave, sealSave, storeCode, storedCode } from '../lib/journalCrypto';
import { isUntouched, sameJson } from '../lib/merge';
import { toCloud } from '../lib/save';
import type { CloudSave } from '../types';
import { useGame } from './store';
import { t as tr } from '../i18n';

const PUSH_DELAY_MS = 1200;
const RETRY_MS = 60_000;

/**
 * `choose`: this device and the account hold different characters, and the player must say what to do.
 * `locked`: the account encrypts journals and this device doesn't have the recovery code, so it neither reads nor
 * uploads until the code is entered.
 */
export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'choose' | 'locked' | 'error';

/** Thrown inside a sync when the account's journal key isn't on this device. */
class Locked extends Error {
  constructor(readonly keyId: string) {
    super('locked');
  }
}

/** The key id a merge ends with: the same three-way rule as mergeSaves uses for settings. */
function pickKey(base?: string, local?: string, remote?: string) {
  if (local === remote || remote === base) return local;
  if (local === base) return remote;
  return local ?? remote;
}

/** The account's journals as stored, opened with this device's key. */
async function openRemote(data: CloudSave): Promise<CloudSave> {
  const keyId = data.settings.journalKeyId;
  if (!keyId) {
    if (hasSealed(data)) throw new Locked('');
    return data;
  }
  const key = await deviceKey(keyId);
  if (!key) throw new Locked(keyId);
  return openSave(data, key);
}

/** What leaves the device: journals sealed while encryption is on. */
async function sealLocal(save: CloudSave): Promise<CloudSave> {
  const keyId = save.settings.journalKeyId;
  if (!keyId) return save;
  const key = await deviceKey(keyId);
  if (!key) throw new Locked(keyId);
  return sealSave(save, key);
}
export type FirstSyncChoice = 'merge' | 'cloud' | 'device';

interface SyncContextValue {
  user: CloudUser | null;
  status: SyncStatus;
  error: string;
  verifyCode: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => void;
  choose: (choice: FirstSyncChoice) => void;
  /** Journal encryption: whether it is on for the account, and whether this device holds the key. */
  journal: { on: boolean; hasKey: boolean; lockedKeyId: string | null };
  /** Turns encryption on with a recovery code the player has saved and typed back. */
  encryptJournals: (code: string) => Promise<void>;
  /** Turns it off: journals are uploaded readable again. */
  stopEncrypting: () => void;
  /** Enters the recovery code on a locked device. Resolves false if it isn't this account's code. */
  unlock: (code: string) => Promise<boolean>;
}

const SyncContext = createContext<SyncContextValue | null>(null);

export function SyncProvider({ children }: { children: ReactNode }) {
  const { state, dispatch } = useGame();
  const [user, setUser] = useState<CloudUser | null>(null);
  const [linkReturn] = useState(() => (cloudEnabled ? cloud.signInReturn(location.href) : null));
  const [watching, setWatching] = useState(() => cloud.mayHaveSession() || linkReturn !== null);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<CloudRow | null>(null);
  const [lockedKeyId, setLockedKeyId] = useState<string | null>(null);
  const [keyCheck, setKeyCheck] = useState(0);
  const [hasKey, setHasKey] = useState(false);
  const keyId = state.settings.journalKeyId;
  useEffect(() => {
    let live = true;
    if (!keyId) setHasKey(false);
    else deviceKey(keyId).then((k) => live && setHasKey(Boolean(k)));
    return () => {
      live = false;
    };
  }, [keyId, keyCheck]);

  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (!watching) return;
    let stop = () => {};
    let gone = false;
    if (linkReturn) {
      // Opened from a sign-in email: land on Settings, where the sync status shows whether it worked.
      cloud.finishLinkSignIn().then((problem) => {
        if (gone) return;
        if (problem) {
          setStatus('error');
          setError(problem);
        }
        location.hash = 'settings';
      });
    }
    cloud
      .watchUser((next) => setUser((old) => (old?.id === next?.id ? old : next)))
      .then((unsubscribe) => (gone ? unsubscribe() : (stop = unsubscribe)))
      .catch(() => {
        // Library not cached and no connection: the game runs on, and the next launch tries again.
        setStatus('error');
        setError(tr("Could not load cloud sync. Reload the page when you are online."));
      });
    return () => {
      gone = true;
      stop();
    };
  }, [watching, linkReturn]);

  // One sync at a time. `turn` changes on sign-out, so a reply that arrives late is ignored.
  const turn = useRef(0);
  const running = useRef(false);
  /** Set from the moment sign-out starts until a player signs in again. */
  const signingOut = useRef(false);
  const again = useRef(false);

  const sync = useCallback(
    async (userId: string) => {
      if (signingOut.current) return;
      if (running.current) {
        again.current = true;
        return;
      }
      running.current = true;
      const mine = turn.current;
      const stale = () => mine !== turn.current;
      setStatus('syncing');
      /** The key id the cloud copy is sealed with after this sync (none: readable), and the one this save ends with. */
      let cloudKeyId: string | undefined;
      const startKeyId = stateRef.current.settings.journalKeyId;
      let localKeyId = startKeyId;
      try {
        do {
          again.current = false;
          const pulled = await cloud.pullSave(userId);
          if (stale()) return;
          // Sealed journals are opened here, so everything below (and the saved base) works on plain text.
          const row = pulled && { ...pulled, data: await openRemote(pulled.data) };
          if (stale()) return;
          cloudKeyId = row?.data.settings.journalKeyId;
          const now = stateRef.current;
          const local = toCloud(now);
          const link = now.sync?.userId === userId ? now.sync : null;

          if (row && !link) {
            if (sameJson(local, row.data)) dispatch({ type: 'linkCloud', userId, version: row.version, base: row.data });
            else if (isUntouched(local)) {
              dispatch({ type: 'adoptCloud', userId, version: row.version, remote: row.data });
              localKeyId = row.data.settings.journalKeyId;
            }
            else {
              setConflict(row);
              setStatus('choose');
              return;
            }
          } else if (row && link && row.version !== link.version) {
            // If this device has changes of its own, the merged save differs from the cloud and gets pushed next.
            dispatch({ type: 'mergeCloud', userId, version: row.version, remote: row.data });
            localKeyId = pickKey(link.base.settings.journalKeyId, local.settings.journalKeyId, row.data.settings.journalKeyId);
          } else if (!row || !link || !sameJson(local, link.base)) {
            const version = await cloud.pushSave(userId, await sealLocal(local), row?.version ?? null);
            if (stale()) return;
            if (version !== null) cloudKeyId = local.settings.journalKeyId;
            if (version === null) again.current = true;
            else dispatch({ type: 'linkCloud', userId, version, base: local });
          }
        } while (again.current);
        // Once the account no longer encrypts and the cloud copy is readable, no device needs the old code.
        // (Not if the player turned encryption on while this sync ran: that key is needed.)
        if (!cloudKeyId && !localKeyId && [startKeyId, localKeyId].includes(stateRef.current.settings.journalKeyId) && storedCode()) {
          forgetCode();
          setKeyCheck((n) => n + 1);
        }
        setError('');
        setLockedKeyId(null);
        setStatus('synced');
      } catch (e) {
        if (stale()) return;
        if (e instanceof Locked) {
          setLockedKeyId(e.keyId);
          setError('');
          setStatus('locked');
          return;
        }
        setError(navigator.onLine ? message(e) : tr("You are offline."));
        setStatus('error');
      } finally {
        if (!stale()) running.current = false;
      }
    },
    [dispatch],
  );

  const userId = user?.id;
  useEffect(() => {
    if (!userId) signingOut.current = false;
  }, [userId]);
  const waiting = status === 'choose' || status === 'locked';
  const linked = state.sync?.userId === userId ? state.sync : undefined;
  const dirty = useMemo(() => Boolean(linked) && !sameJson(toCloud(state), linked!.base), [state, linked]);

  // Pull on sign-in, and whenever the app comes back to the front or online.
  useEffect(() => {
    if (!userId || waiting) return;
    const pull = () => document.visibilityState === 'visible' && sync(userId);
    pull();
    document.addEventListener('visibilitychange', pull);
    window.addEventListener('online', pull);
    return () => {
      document.removeEventListener('visibilitychange', pull);
      window.removeEventListener('online', pull);
    };
  }, [userId, waiting, sync]);

  // Push after changes: shortly after the last one, or at once if the app goes to the background.
  useEffect(() => {
    if (!userId || waiting || !dirty) return;
    const push = () => sync(userId);
    const onHide = () => document.visibilityState === 'hidden' && push();
    const timer = setTimeout(push, PUSH_DELAY_MS);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [userId, waiting, dirty, state, sync]);

  useEffect(() => {
    if (!userId || status !== 'error') return;
    const timer = setTimeout(() => sync(userId), RETRY_MS);
    return () => clearTimeout(timer);
  }, [userId, status, sync]);

  const value: SyncContextValue = {
    user,
    status,
    error,
    async verifyCode(email, code) {
      await cloud.verifyCode(email, code);
      setWatching(true);
    },
    async signOut() {
      // Unlink first. The library announces the sign-out (and the screen says "Signed out") before its own
      // call returns; a page closed in that gap must not come back still linked to the account.
      // The save stays. Without the link, a new game started here can never erase the cloud copy.
      signingOut.current = true;
      turn.current++;
      running.current = false;
      again.current = false;
      dispatch({ type: 'unlinkCloud' });
      setConflict(null);
      setStatus('idle');
      await cloud.signOut().catch(() => {});
      setUser(null);
    },
    syncNow: () => userId && sync(userId),
    journal: { on: Boolean(keyId), hasKey, lockedKeyId: status === 'locked' ? lockedKeyId : null },
    async encryptJournals(code) {
      const key = await keyFromCode(code);
      if (!key) throw new Error(tr("That is not a recovery code."));
      storeCode(key.id, code);
      setKeyCheck((n) => n + 1);
      dispatch({ type: 'updateSettings', patch: { journalKeyId: key.id } });
    },
    stopEncrypting() {
      // The code is forgotten after the next sync, which still has to open the cloud copy sealed with it.
      dispatch({ type: 'updateSettings', patch: { journalKeyId: undefined } });
    },
    async unlock(code) {
      const key = await keyFromCode(code);
      if (!key || (lockedKeyId && key.id !== lockedKeyId)) return false;
      storeCode(key.id, code);
      setKeyCheck((n) => n + 1);
      setLockedKeyId(null);
      setStatus('idle');
      if (userId) sync(userId);
      return true;
    },
    choose(choice) {
      if (!conflict || !userId) return;
      const { version, data } = conflict;
      if (choice === 'merge') dispatch({ type: 'mergeCloud', userId, version, remote: data });
      else if (choice === 'cloud') dispatch({ type: 'adoptCloud', userId, version, remote: data });
      else dispatch({ type: 'linkCloud', userId, version, base: data });
      setConflict(null);
      setStatus('idle');
    },
  };
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

function message(e: unknown) {
  const text = e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e);
  return /failed to fetch|load failed|networkerror/i.test(text) ? tr("Could not reach the sync server.") : text;
}

export function useSync() {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error(tr("useSync must be used inside <SyncProvider>"));
  return ctx;
}
