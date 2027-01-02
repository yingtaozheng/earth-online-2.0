import { useState } from 'react';
import { JournalEncryption } from '../components/JournalEncryption';
import { PlayerCardSection } from '../components/PlayerCard';
import { LEGAL } from '../data/legal';
import { sendCode } from '../lib/cloud';
import { useSync, type SyncStatus } from '../state/sync';

const STATUS_TEXT: Record<SyncStatus, string> = {
  idle: 'Connecting…',
  syncing: 'Syncing…',
  synced: '● Synced',
  choose: 'Needs your choice',
  locked: '🔒 Needs your recovery code',
  error: 'Not synced',
};

export function CloudSection() {
  const { user, status, error, signOut, syncNow, choose, journal } = useSync();
  return (
    <section className="card stack">
      <div className="spread">
        <h2 style={{ margin: 0 }}>☁️ Sync between devices</h2>
        <span className={`chip ${user && status === 'synced' ? 'good' : ''}`} data-sync={user ? status : 'signed-out'}>
          {user ? STATUS_TEXT[status] : '○ Signed out'}
        </span>
      </div>
      {!user && <SignIn />}
      {user && (
        <>
          {/* On a device without the code, asking for it comes first. */}
          {status === 'locked' && <JournalEncryption />}
          <PlayerCardSection userId={user.id} />
          <span className="small muted">
            Signed in as <strong>{user.email}</strong>. Changes upload by themselves; other devices pick them up when you
            open the game there.
          </span>
          {status === 'choose' && (
            <div className="notice stack">
              <strong>This device and your account have different characters.</strong>
              <span className="small">
                Merging keeps the check-ins, tasks and history of both. The other two options replace one with the other for
                good.
              </span>
              <div className="row">
                <button className="btn primary" onClick={() => choose('merge')}>
                  Merge both
                </button>
                <button
                  className="btn"
                  onClick={() => confirm('Replace the character on this device with the one in your account?') && choose('cloud')}
                >
                  Use my account's
                </button>
                <button
                  className="btn"
                  onClick={() => confirm('Replace the character in your account with the one on this device?') && choose('device')}
                >
                  Use this device's
                </button>
              </div>
            </div>
          )}
          <div className="row">
            <button className="btn small" disabled={status === 'syncing' || status === 'choose' || status === 'locked'} onClick={syncNow}>
              Sync now
            </button>
            <button className="btn small" onClick={signOut}>
              Sign out
            </button>
          </div>
          {status !== 'locked' && <JournalEncryption />}
        </>
      )}
      {error && (
        <div className="notice error small">
          {error} {user && 'Your changes are safe on this device and will upload later.'}
        </div>
      )}
      <span className="small muted">
        Synced: your character, history, tasks, rules and the text of your check-ins. They are stored in this app's online
        database, where whoever runs the app could read them
        {journal.on ? ', except your journals, which are encrypted' : ' unless you turn on journal encryption'}. AI keys
        never leave this device, so add them on each one.{' '}
        <a href={LEGAL.privacy} target="_blank" rel="noopener">
          Privacy Policy
        </a>
      </span>
    </section>
  );
}

export function SignIn() {
  const { verifyCode } = useSync();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!sent ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            attempt(async () => {
              await sendCode(email.trim());
              setSent(true);
            });
          }}
        >
          <input
            type="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            aria-label="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{ flex: 1, minWidth: 200 }}
          />
          <button className="btn primary" disabled={busy}>
            {busy ? 'Sending…' : 'Email me a sign-in link'}
          </button>
        </form>
      ) : (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            attempt(() => verifyCode(email.trim(), code.trim()));
          }}
        >
          <span className="small" style={{ flexBasis: '100%' }}>
            We emailed <strong>{email.trim()}</strong>. Open the sign-in link on this device; if it opens in a
            different browser, you are signed in there instead. If the email shows a code, you can enter it here.
          </span>
          <input
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\s*[0-9]{6,10}\s*"
            placeholder="12345678"
            aria-label="Code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            style={{ flex: 1, minWidth: 120 }}
          />
          <button className="btn primary" disabled={busy}>
            {busy ? 'Checking…' : 'Sign in'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setSent(false)}>
            Back
          </button>
        </form>
      )}
      {error && <div className="notice error small">{error}</div>}
    </>
  );
}
