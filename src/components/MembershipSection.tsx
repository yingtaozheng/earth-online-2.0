import { useState } from 'react';
import { redeemLicenseKey, removeMyDevice, type MembershipResult } from '../lib/cloud';
import {
  endsText,
  formatCodeInput,
  formatDay,
  looksLikeCode,
  redeemErrorText,
  removeWaitText,
  TIER_NAMES,
  type MembershipDevice,
} from '../lib/membership';
import { setMembership, useMembership } from '../state/membership';
import { useSync } from '../state/sync';
import { t as tr } from '../i18n';

/** Settings → Membership: the account's tier, a box for license keys, and the devices listed under the account. */
export function MembershipSection() {
  const { user } = useSync();
  const membership = useMembership(user?.id ?? null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  if (!user || !membership) return null;
  const m = membership;
  const paid = m.tier !== 'free';

  async function run(action: () => Promise<MembershipResult>, success: string, explain: (r: { error: string; retryAt?: string }) => string) {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (result.ok) {
        setMembership(user!.id, result.membership);
        setMessage({ text: success });
        return true;
      }
      setMessage({ text: explain(result), error: true });
    } catch (e) {
      setMessage({ text: tr("Something went wrong: {0}", { 0: e instanceof Error ? e.message : String(e) }), error: true });
    } finally {
      setBusy(false);
    }
    return false;
  }

  async function redeem(e: React.FormEvent) {
    e.preventDefault();
    if (!looksLikeCode(code)) return setMessage({ text: tr("A code looks like EARTH-XXXX-XXXX-XXXX."), error: true });
    const ok = await run(() => redeemLicenseKey(code), 'Code redeemed.', (r) => redeemErrorText(r.error, r.retryAt));
    if (ok) setCode('');
  }

  function remove(d: MembershipDevice) {
    const counted = paid && d.active;
    const warning = counted ? ' You can remove a counted device once every 30 days.' : '';
    if (!confirm(tr("Remove \"{0}\" from your account?{1}", { 0: d.label, 1: warning }))) return;
    void run(
      () => removeMyDevice(d.id),
      `Removed ${d.label}.`,
      (r) => (r.error === 'wait' && r.retryAt ? removeWaitText(r.retryAt) : `Could not remove it (${r.error}).`),
    );
  }

  return (
    <section className="card stack membership" data-tier={m.tier}>
      <div className="spread">
        <h2 style={{ margin: 0 }}>{tr("🎟️ Membership")}</h2>
        <span className={`chip tier-chip ${paid ? 'paid' : ''}`}>{tr(TIER_NAMES[m.tier])}</span>
      </div>
      <span className="small muted">
        {paid
          ? tr(m.maxDevices === 1 ? '{0} {1}, on up to {2} device.' : '{0} {1}, on up to {2} devices.', { 0: tr(TIER_NAMES[m.tier]), 1: endsText(m), 2: m.maxDevices })
          : tr("Everyone starts on Free. A license key can unlock another tier.")}{' '}
        {tr("Your tier sets how much you can use the Game Master: see Tiers below.")}
      </span>
      {paid && !m.deviceActive && (
        <div className="notice small" data-device-waiting>
          {tr(
            m.maxDevices === 1
              ? 'Your {0} membership is in use on {1} other device, so this one is on Free for now. Remove a device below to use it here.'
              : 'Your {0} membership is in use on {1} other devices, so this one is on Free for now. Remove a device below to use it here.',
            { 0: tr(TIER_NAMES[m.tier]), 1: m.maxDevices },
          )}
        </div>
      )}

      <form className="row redeem-form" onSubmit={redeem}>
        <input
          className="mono"
          style={{ flex: 1, minWidth: 220 }}
          aria-label={tr("License key")}
          placeholder={tr("EARTH-XXXX-XXXX-XXXX")}
          autoComplete="off"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(formatCodeInput(e.target.value))}
        />
        <button className="btn primary" disabled={busy || !code}>
          {tr("Redeem")}
        </button>
      </form>
      {message && (
        <div className={`small ${message.error ? 'notice error' : 'muted'}`} role="status">
          {message.text}
        </div>
      )}

      {m.devices.length > 0 && (
        <div className="stack device-list">
          <strong className="small">{tr("Devices on this account")}</strong>
          {m.devices.map((d) => (
            <div key={d.id} className="device-row" data-device-active={d.active}>
              <div>
                <span>{d.label}</span>
                {d.thisDevice && <span className="chip small">{tr("This device")}</span>}
                {paid && <span className={`chip small ${d.active ? 'good' : ''}`}>{d.active ? tr("Counts") : tr("Waiting")}</span>}
                <span className="small muted device-dates">
                  {tr("First used ")}{formatDay(d.firstSeen)}{tr(" · last seen ")}{formatDay(d.lastSeen)}
                </span>
              </div>
              <button className="btn small" disabled={busy} onClick={() => remove(d)}>
                {tr("Remove")}
              </button>
            </div>
          ))}
          {paid && m.nextUnbindAt && <span className="small muted">{removeWaitText(m.nextUnbindAt)}</span>}
        </div>
      )}
    </section>
  );
}
