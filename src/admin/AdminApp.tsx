import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Modal } from '../components/Modal';
import { VERSION_LABEL } from '../data/app';
import { cloudEnabled } from '../data/cloud';
import { formatPlayerNo } from '../lib/player';
import { TIER_NAMES, formatDay } from '../lib/membership';
import * as api from './api';

type Tab = 'players' | 'ai' | 'keys' | 'audit' | 'tools';
const TABS: { id: Tab; label: string }[] = [
  { id: 'players', label: 'Players' },
  { id: 'ai', label: 'Earth Online AI' },
  { id: 'keys', label: 'License keys' },
  { id: 'audit', label: 'Audit log' },
  { id: 'tools', label: 'Tools' },
];
const PAID: api.PaidTier[] = ['beta', 'pro', 'sponsor', 'developer'];
const DURATIONS: { label: string; days: number | null }[] = [
  { label: '30 days', days: 30 },
  { label: '90 days', days: 90 },
  { label: '1 year', days: 365 },
  { label: 'Permanent', days: null },
];
/** 30 days / 90 days / 1 year / permanent, or a number of days typed in. `days` null = permanent. */
function DurationPicker({ label, days, onChange }: { label: string; days: number | null; onChange: (days: number | null) => void }) {
  const preset = DURATIONS.some((d) => d.days === days);
  const [custom, setCustom] = useState(!preset);
  return (
    <>
      <select
        aria-label={label}
        value={custom ? 'custom' : String(days)}
        onChange={(e) => {
          const v = e.target.value;
          setCustom(v === 'custom');
          if (v !== 'custom') onChange(v === 'null' ? null : Number(v));
          else onChange(days ?? 30);
        }}
      >
        {DURATIONS.map((d) => (
          <option key={d.label} value={String(d.days)}>
            {d.label}
          </option>
        ))}
        <option value="custom">Custom…</option>
      </select>
      {custom && (
        <input
          type="number"
          aria-label={`${label} in days`}
          min={1}
          max={3650}
          value={days ?? 30}
          onChange={(e) => onChange(Math.max(1, Math.min(3650, Number(e.target.value) || 1)))}
          style={{ width: 90 }}
        />
      )}
    </>
  );
}

const MAKE_ADMIN_SQL = `update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role": "admin"}' where email = 'you@example.com';`;

const day = (iso: string | null) => (iso ? formatDay(iso) : '—');
const plusDays = (from: string | null, days: number) =>
  new Date(Math.max(Date.now(), from ? Date.parse(from) : 0) + days * 86_400_000).toISOString();
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs an action, showing "busy" and any error; returns whether it worked. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

export function AdminApp() {
  const [me, setMe] = useState<{ email: string; admin: boolean } | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('players');

  useEffect(() => {
    if (!cloudEnabled) return setMe(null);
    api.whoAmI().then(setMe, () => setMe(null));
  }, []);

  let body: ReactNode;
  if (!cloudEnabled) body = <p>This build has no Supabase project, so there is nothing to manage.</p>;
  else if (me === undefined) body = <p className="muted">Checking your session…</p>;
  else if (me === null)
    body = (
      <div className="card stack" data-admin-state="signed-out">
        <strong>Sign in first.</strong>
        <span>
          Open the game in this browser, sign in under Settings → Sync between devices, then come back here. The console uses
          the same session.
        </span>
        <a className="btn primary" href="../#settings">
          Open the game
        </a>
      </div>
    );
  else if (!me.admin)
    body = (
      <div className="card stack" data-admin-state="not-admin">
        <strong>{me.email} is not an admin.</strong>
        <span className="small">
          In Supabase's SQL editor, run this with your email, then sign out and in again in the game so your session carries
          the role:
        </span>
        <code className="admin-code">{MAKE_ADMIN_SQL}</code>
      </div>
    );
  else
    body = (
      <>
        <nav className="admin-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`btn ${tab === t.id ? 'primary' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        {tab === 'players' && <PlayersTab />}
        {tab === 'ai' && <AiTab />}
        {tab === 'keys' && <KeysTab />}
        {tab === 'audit' && <AuditTab />}
        {tab === 'tools' && <ToolsTab />}
      </>
    );

  return (
    <div className="admin">
      <header className="admin-head spread">
        <div className="brand">
          <img src="../icon.svg" alt="" />
          <div>
            EARTH ONLINE · ADMIN
            <small>
              {VERSION_LABEL}
              {me ? ` · ${me.email}` : ''}
            </small>
          </div>
        </div>
        <a className="btn small" href="../">
          Back to the game
        </a>
      </header>
      {body}
    </div>
  );
}

// ─── Players ─────────────────────────────────────────────────────────────────────────────────────────────────────

function PlayersTab() {
  const [users, setUsers] = useState<api.AdminUser[] | null>(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<api.AdminUser | null>(null);
  const { error, run } = useAction();
  const load = useCallback(() => run(async () => setUsers(await api.listUsers())), [run]);
  useEffect(() => void load(), [load]);

  const q = filter.trim().toLowerCase();
  const shown = (users ?? []).filter(
    (u) => !q || [u.email, u.note, u.playerNo && formatPlayerNo(u.playerNo), TIER_NAMES[u.tier]].some((v) => v && String(v).toLowerCase().includes(q)),
  );
  const counts = (users ?? []).reduce<Record<string, number>>((c, u) => ({ ...c, [u.tier]: (c[u.tier] ?? 0) + 1 }), {});

  return (
    <section className="card stack" data-admin-tab="players">
      <div className="spread">
        <h2 style={{ margin: 0 }}>Players</h2>
        <span className="small muted">
          {users
            ? `${users.length} account${users.length === 1 ? '' : 's'} · ` + (['free', ...PAID] as const).map((t) => `${TIER_NAMES[t]} ${counts[t] ?? 0}`).join(' · ')
            : 'Loading…'}
        </span>
      </div>
      <div className="row">
        <input placeholder="Search email, note, #number, tier" aria-label="Search players" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
        <button className="btn small" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      {error && <div className="notice error small">{error}</div>}
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>No.</th>
              <th>Email</th>
              <th>Note</th>
              <th>Tier</th>
              <th>Until</th>
              <th>Devices</th>
              <th>Last sign-in</th>
              <th>AI this month</th>
              <th>Warnings</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.userId} data-user={u.email}>
                <td className="mono">{u.playerNo ? formatPlayerNo(u.playerNo) : '—'}</td>
                <td>
                  {u.email}
                  {!u.confirmed && <span className="chip small">unconfirmed</span>}
                </td>
                <td>{u.note ?? ''}</td>
                <td>
                  <span className={`chip tier-chip ${u.tier !== 'free' ? 'paid' : ''}`}>{TIER_NAMES[u.tier]}</span>
                </td>
                <td>{u.tier === 'free' ? '' : u.endsAt ? day(u.endsAt) : 'Permanent'}</td>
                <td className="mono">{u.maxDevices ? `${u.devices}/${u.maxDevices}` : u.devices}</td>
                <td>{day(u.lastSignInAt)}</td>
                <td className="mono">
                  {api.usd(u.aiCostMonth)}
                  <span className="muted"> · {u.aiRequests7d}/7d</span>
                  {u.aiBlocked && <span className="chip small">blocked</span>}
                </td>
                <td>{u.failedRedeems24h >= 5 ? `⚠️ ${u.failedRedeems24h} wrong codes in 24 h` : u.failedRedeems24h ? `${u.failedRedeems24h} wrong codes` : ''}</td>
                <td>
                  <button className="btn small" onClick={() => setOpen(u)}>
                    Manage
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <PlayerPanel
          user={open}
          onClose={() => setOpen(null)}
          onChanged={async () => {
            const fresh = await api.listUsers();
            setUsers(fresh);
            setOpen((o) => fresh.find((u) => u.userId === o?.userId) ?? null);
          }}
        />
      )}
    </section>
  );
}

function PlayerPanel({ user, onClose, onChanged }: { user: api.AdminUser; onClose: () => void; onChanged: () => Promise<void> }) {
  const [detail, setDetail] = useState<api.UserDetail | null>(null);
  const [note, setNote] = useState(user.note ?? '');
  const [form, setForm] = useState({ tier: 'beta' as api.PaidTier, days: 90 as number | null, maxDevices: 1, note: '' });
  const { busy, error, run } = useAction();
  const load = useCallback(() => run(async () => setDetail(await api.userDetail(user.userId))), [run, user.userId]);
  useEffect(() => void load(), [load]);

  const act = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      await Promise.all([load(), onChanged()]);
    });

  function submitGrant(e: FormEvent) {
    e.preventDefault();
    void act(() => api.grant(user.userId, form.tier, form.days, form.maxDevices, form.note.trim() || null));
  }

  const title = `${user.playerNo ? formatPlayerNo(user.playerNo) + ' · ' : ''}${user.email}`;
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack admin-panel" data-admin-panel={user.email}>
        {error && <div className="notice error small">{error}</div>}
        {detail && (
          <>
            <div className="row">
              <span className={`chip tier-chip ${detail.membership.tier !== 'free' ? 'paid' : ''}`}>{TIER_NAMES[detail.membership.tier]}</span>
              <span className="small muted">
                {detail.membership.tier === 'free'
                  ? 'No active entitlement.'
                  : `${detail.membership.endsAt ? `until ${day(detail.membership.endsAt)}` : 'permanent'} · up to ${detail.membership.maxDevices} device(s)`}
              </span>
            </div>

            <h3>Entitlements</h3>
            {detail.entitlements.length === 0 && <span className="small muted">None.</span>}
            {detail.entitlements.map((e) => (
              <div key={e.id} className="admin-ent" data-entitlement={e.id}>
                <div className="row">
                  <strong>{TIER_NAMES[e.tier]}</strong>
                  <span className={`chip small ${e.status === 'active' ? 'good' : ''}`}>{e.status}</span>
                  <span className="small muted">
                    {e.source} · from {day(e.starts_at)} · {e.ends_at ? `until ${day(e.ends_at)}` : 'permanent'} · {e.max_devices} device(s)
                    {e.note ? ` · ${e.note}` : ''}
                  </span>
                </div>
                <div className="row">
                  <button className="btn small" disabled={busy} onClick={() => act(() => api.updateEntitlement(e.id, { endsAt: plusDays(e.ends_at, 30) }))}>
                    +30 days
                  </button>
                  <button className="btn small" disabled={busy} onClick={() => act(() => api.updateEntitlement(e.id, { endsAt: plusDays(e.ends_at, 365) }))}>
                    +1 year
                  </button>
                  <button className="btn small" disabled={busy || !e.ends_at} onClick={() => act(() => api.updateEntitlement(e.id, { permanent: true }))}>
                    Make permanent
                  </button>
                  <select
                    aria-label="Change tier"
                    value={e.tier}
                    disabled={busy}
                    onChange={(ev) => act(() => api.updateEntitlement(e.id, { tier: ev.target.value as api.PaidTier }))}
                  >
                    {PAID.map((t) => (
                      <option key={t} value={t}>
                        {TIER_NAMES[t]}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Devices"
                    value={e.max_devices}
                    disabled={busy}
                    onChange={(ev) => act(() => api.updateEntitlement(e.id, { maxDevices: Number(ev.target.value) }))}
                  >
                    {[1, 2, 3].map((n) => (
                      <option key={n} value={n}>
                        {n} device{n > 1 ? 's' : ''}
                      </option>
                    ))}
                  </select>
                  {e.status === 'active' ? (
                    <>
                      <button className="btn small" disabled={busy} onClick={() => act(() => api.updateEntitlement(e.id, { status: 'paused' }))}>
                        Pause
                      </button>
                      <button
                        className="btn small danger"
                        disabled={busy}
                        onClick={() => confirm(`Revoke ${TIER_NAMES[e.tier]} for ${user.email}?`) && act(() => api.updateEntitlement(e.id, { status: 'revoked' }))}
                      >
                        Revoke
                      </button>
                    </>
                  ) : (
                    <button className="btn small" disabled={busy} onClick={() => act(() => api.updateEntitlement(e.id, { status: 'active' }))}>
                      Reactivate
                    </button>
                  )}
                </div>
              </div>
            ))}

            <form className="row admin-grant" onSubmit={submitGrant}>
              <strong className="small">Grant</strong>
              <select aria-label="Grant tier" value={form.tier} onChange={(e) => setForm({ ...form, tier: e.target.value as api.PaidTier })}>
                {PAID.map((t) => (
                  <option key={t} value={t}>
                    {TIER_NAMES[t]}
                  </option>
                ))}
              </select>
              <DurationPicker label="Grant duration" days={form.days} onChange={(days) => setForm({ ...form, days })} />
              <select aria-label="Grant devices" value={form.maxDevices} onChange={(e) => setForm({ ...form, maxDevices: Number(e.target.value) })}>
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n} device{n > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
              <input aria-label="Grant note" placeholder="Note (optional)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              <button className="btn primary small" disabled={busy}>
                Grant
              </button>
            </form>

            <h3>Devices</h3>
            {detail.membership.devices.length === 0 && <span className="small muted">None yet.</span>}
            {detail.membership.devices.map((d) => (
              <div key={d.id} className="device-row">
                <div>
                  <span>{d.label}</span>
                  {detail.membership.maxDevices && <span className={`chip small ${d.active ? 'good' : ''}`}>{d.active ? 'Counts' : 'Waiting'}</span>}
                  <span className="small muted device-dates">
                    First used {day(d.firstSeen)} · last seen {day(d.lastSeen)}
                  </span>
                </div>
                <div className="row">
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={() => {
                      const label = prompt('Name this device', d.label);
                      if (label && label.trim()) void act(() => api.renameDevice(d.id, label));
                    }}
                  >
                    Rename
                  </button>
                  <button className="btn small" disabled={busy} onClick={() => act(() => api.resetDevices(user.userId, d.id))}>
                    Remove
                  </button>
                </div>
              </div>
            ))}
            {detail.membership.devices.length > 1 && (
              <button
                className="btn small"
                disabled={busy}
                onClick={() => confirm(`Remove all of ${user.email}'s devices?`) && act(() => api.resetDevices(user.userId, null))}
              >
                Remove all devices
              </button>
            )}

            <h3>Earth Online AI</h3>
            <div className="row">
              <span className="small">
                {api.usd(user.aiCostMonth)} this month · {user.aiRequests7d} requests in the last 7 days
                {user.aiBlocked ? ' · blocked' : ''}
              </span>
              {user.aiBlocked ? (
                <button className="btn small" disabled={busy} onClick={() => act(() => api.setAiBlocked(user.userId, false, null))}>
                  Unblock hosted AI
                </button>
              ) : (
                <button
                  className="btn small danger"
                  disabled={busy}
                  onClick={() => {
                    const reason = prompt(`Block Earth Online AI for ${user.email}? Their own API key keeps working. Reason (optional):`, '');
                    if (reason !== null) void act(() => api.setAiBlocked(user.userId, true, reason.trim() || null));
                  }}
                >
                  Block hosted AI
                </button>
              )}
            </div>

            <h3>Note</h3>
            <div className="row">
              <input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Only you see this" style={{ flex: 1, minWidth: 200 }} />
              <button className="btn small" disabled={busy || note === (user.note ?? '')} onClick={() => act(() => api.setNote(user.userId, note))}>
                Save note
              </button>
            </div>

            <h3>Codes tried</h3>
            {detail.redemptions.length === 0 && <span className="small muted">None.</span>}
            <ul className="admin-list small">
              {detail.redemptions.slice(0, 20).map((r, i) => (
                <li key={i}>
                  {new Date(r.at).toLocaleString()} · {r.ok ? `redeemed …${r.hint}` : `failed (${r.reason})${r.hint ? ` …${r.hint}` : ''}`}
                </li>
              ))}
            </ul>
            {detail.unbinds.length > 0 && (
              <span className="small muted">
                Removed devices themselves: {detail.unbinds.map((u) => `${u.label ?? 'device'} (${day(u.at)})`).join(', ')}
              </span>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// ─── Earth Online AI ─────────────────────────────────────────────────────────────────────────────────────────────

const TIER_FIELDS: { key: keyof api.TierLimits; label: string; step?: number }[] = [
  { key: 'checkin', label: 'Check-ins / 7 days' },
  { key: 'quests', label: 'Quest suggestions / 7 days' },
  { key: 'rules', label: 'Rule readings / month' },
  { key: 'chars', label: 'Note length (characters)' },
  { key: 'interval', label: 'Seconds between requests' },
  { key: 'concurrent', label: 'Requests at once' },
  { key: 'monthlyCost', label: 'Monthly cost cap ($)', step: 0.01 },
  { key: 'maxOutput', label: 'Output cap (tokens)' },
];
const TIER_KEYS = ['guest', 'free', 'beta', 'pro', 'sponsor', 'developer'] as const;
const AI_TIER_LABELS: Record<(typeof TIER_KEYS)[number], string> = { guest: 'Guest', ...TIER_NAMES };

function AiTab() {
  const [overview, setOverview] = useState<api.AiOverview | null>(null);
  const [config, setConfig] = useState<api.AiConfig | null>(null);
  const [saved, setSaved] = useState('');
  const { busy, error, run } = useAction();
  const load = useCallback(
    () =>
      run(async () => {
        const [o, c] = await Promise.all([api.aiOverview(), api.aiSettings()]);
        setOverview(o);
        setConfig(c);
      }),
    [run],
  );
  useEffect(() => void load(), [load]);

  const setTier = (tier: (typeof TIER_KEYS)[number], key: keyof api.TierLimits, value: string | number | undefined) =>
    setConfig((c) => c && { ...c, tiers: { ...c.tiers, [tier]: { ...c.tiers[tier], [key]: value } } });
  const setModel = (name: string, key: string, value: string | number | null) =>
    setConfig((c) => c && { ...c, models: { ...c.models, [name]: { ...c.models[name], [key]: value } } });
  const num = (v: string) => (v === '' ? 0 : Number(v));

  function save(e: FormEvent) {
    e.preventDefault();
    if (!config) return;
    setSaved('');
    void run(async () => {
      await api.setAiSettings(config);
      setSaved('Saved. New requests use these settings straight away.');
      setOverview(await api.aiOverview());
    });
  }

  return (
    <section className="card stack" data-admin-tab="ai">
      <div className="spread">
        <h2 style={{ margin: 0 }}>Earth Online AI</h2>
        <button className="btn small" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      {error && <div className="notice error small">{error}</div>}
      {overview && (
        <>
          <div className="admin-stats">
            <div>
              <span className="small muted">Today (UTC)</span>
              <strong>{api.usd(overview.today)}</strong>
              <span className="small muted">
                {overview.requestsToday} requests · warn at {api.usd(overview.notifyAt)}, stop at {api.usd(overview.stopAt)}
              </span>
            </div>
            <div>
              <span className="small muted">This month</span>
              <strong>{api.usd(overview.month)}</strong>
            </div>
            {overview.guests && (
              <div data-ai-guests>
                <span className="small muted">Guests this month</span>
                <strong>{api.usd(overview.guests.month)}</strong>
                <span className="small muted">
                  {overview.guests.requests} requests · {overview.guests.accounts} guest accounts
                </span>
              </div>
            )}
            <div>
              <span className="small muted">Status</span>
              <strong>{!overview.enabled ? 'Switched off' : overview.sitePaused ? 'Paused for today' : 'Running'}</strong>
            </div>
          </div>
          <div className="stack" data-ai-alerts>
            <strong className="small">Warnings</strong>
            {overview.alerts.length === 0 && <span className="small muted">None. Nothing here pauses anyone by itself.</span>}
            {overview.alerts.map((a, i) => (
              <div key={i} className="notice small">
                ⚠️ {a.email ? `${a.email}: ` : ''}
                {a.text}
              </div>
            ))}
            <span className="small muted">
              {overview.emailed?.length
                ? `Emailed to admin@earthlog.online today: ${overview.emailed.length}.`
                : 'New warnings are emailed to admin@earthlog.online, each once a day.'}
            </span>
          </div>
          {overview.topUsers.length > 0 && (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th>Cost this month</th>
                    <th>Requests</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.topUsers.map((u) => (
                    <tr key={u.email}>
                      <td>
                        {u.playerNo ? `${formatPlayerNo(u.playerNo)} ` : ''}
                        {u.email}
                      </td>
                      <td className="mono">{api.usd(u.cost)}</td>
                      <td className="mono">{u.requests}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {config && (
        <form className="stack" onSubmit={save} data-ai-settings>
          <h3>Limits per tier</h3>
          <div className="admin-table-wrap">
            <table className="admin-table admin-form-table">
              <thead>
                <tr>
                  <th />
                  {TIER_KEYS.map((t) => (
                    <th key={t}>{AI_TIER_LABELS[t]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {TIER_FIELDS.map((f) => (
                  <tr key={f.key}>
                    <td>{f.label}</td>
                    {TIER_KEYS.map((t) => (
                      <td key={t}>
                        <input
                          type="number"
                          min={0}
                          step={f.step ?? 1}
                          aria-label={`${AI_TIER_LABELS[t]} ${f.label}`}
                          value={String(config.tiers[t]?.[f.key] ?? '')}
                          onChange={(e) => setTier(t, f.key, num(e.target.value))}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <td>Model</td>
                  {TIER_KEYS.map((t) => (
                    <td key={t}>
                      <select aria-label={`${AI_TIER_LABELS[t]} model`} value={config.tiers[t]?.model ?? ''} onChange={(e) => setTier(t, 'model', e.target.value)}>
                        {Object.keys(config.models).map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>At the cost cap</td>
                  {TIER_KEYS.map((t) => (
                    <td key={t}>
                      <select
                        aria-label={`${AI_TIER_LABELS[t]} at the cost cap`}
                        value={config.tiers[t]?.fallback ?? ''}
                        onChange={(e) => setTier(t, 'fallback', e.target.value || undefined)}
                      >
                        <option value="">Stop</option>
                        {Object.keys(config.models).map((m) => (
                          <option key={m} value={m}>
                            Switch to {m}
                          </option>
                        ))}
                      </select>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

          <h3>Models</h3>
          <div className="admin-table-wrap">
            <table className="admin-table admin-form-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>OpenAI model id</th>
                  <th>$ / M input</th>
                  <th>$ / M output</th>
                  <th>Thinking</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(config.models).map(([name, m]) => (
                  <tr key={name}>
                    <td className="mono">{name}</td>
                    <td>
                      <input aria-label={`${name} model id`} value={m.id} onChange={(e) => setModel(name, 'id', e.target.value.trim())} />
                    </td>
                    <td>
                      <input type="number" min={0} step={0.01} aria-label={`${name} input price`} value={m.input} onChange={(e) => setModel(name, 'input', num(e.target.value))} />
                    </td>
                    <td>
                      <input type="number" min={0} step={0.01} aria-label={`${name} output price`} value={m.output} onChange={(e) => setModel(name, 'output', num(e.target.value))} />
                    </td>
                    <td>
                      <select aria-label={`${name} thinking`} value={m.reasoning ?? ''} onChange={(e) => setModel(name, 'reasoning', e.target.value || null)}>
                        <option value="none">none</option>
                        <option value="low">low</option>
                        <option value="medium">medium</option>
                        <option value="">model default</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3>Whole site</h3>
          <div className="admin-key-form">
            <label>
              <span>
                <input type="checkbox" checked={config.enabled} onChange={(e) => setConfig({ ...config, enabled: e.target.checked })} /> Earth
                Online AI is on
              </span>
            </label>
            <label>
              Warn at ($ per day)
              <input type="number" min={0} step={0.5} value={config.dailyNotifyUsd} onChange={(e) => setConfig({ ...config, dailyNotifyUsd: num(e.target.value) })} />
            </label>
            <label>
              Stop at ($ per day)
              <input type="number" min={0} step={0.5} value={config.dailyStopUsd} onChange={(e) => setConfig({ ...config, dailyStopUsd: num(e.target.value) })} />
            </label>
            <label>
              Requests per IP per day
              <input type="number" min={1} value={config.ipPerDay} onChange={(e) => setConfig({ ...config, ipPerDay: num(e.target.value) })} />
            </label>
            <label>
              Prompt allowance beyond notes (characters)
              <input type="number" min={0} step={1000} value={config.promptOverhead} onChange={(e) => setConfig({ ...config, promptOverhead: num(e.target.value) })} />
            </label>
          </div>
          <div className="row">
            <button className="btn primary" disabled={busy}>
              Save settings
            </button>
            {saved && <span className="small">{saved}</span>}
          </div>
        </form>
      )}
    </section>
  );
}

// ─── License keys ────────────────────────────────────────────────────────────────────────────────────────────────

function KeysTab() {
  const [keys, setKeys] = useState<api.LicenseKey[] | null>(null);
  const [form, setForm] = useState({ count: 1, tier: 'beta' as api.PaidTier, days: 90 as number | null, maxDevices: 1, maxUses: 1, expiresAt: '', note: '' });
  const [made, setMade] = useState<{ codes: string[]; csv: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useAction();
  const load = useCallback(() => run(async () => setKeys(await api.listKeys())), [run]);
  useEffect(() => void load(), [load]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const spec = {
      count: form.count,
      tier: form.tier,
      days: form.days,
      maxDevices: form.maxDevices,
      maxUses: form.maxUses,
      expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`).toISOString() : null,
      note: form.note.trim() || null,
    };
    void run(async () => {
      const codes = await api.createKeys(spec);
      setMade({ codes, csv: api.keysCsv(codes, spec) });
      setCopied(false);
      setKeys(await api.listKeys());
    });
  }

  function download() {
    if (!made) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([made.csv], { type: 'text/csv' }));
    link.download = `earth-online-codes-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }

  return (
    <section className="card stack" data-admin-tab="keys">
      <h2 style={{ margin: 0 }}>License keys</h2>
      <form className="admin-key-form" onSubmit={submit}>
        <label>
          How many
          <input type="number" min={1} max={200} value={form.count} onChange={(e) => setForm({ ...form, count: Math.max(1, Math.min(200, Number(e.target.value) || 1)) })} />
        </label>
        <label>
          Tier
          <select value={form.tier} onChange={(e) => setForm({ ...form, tier: e.target.value as api.PaidTier })}>
            {PAID.map((t) => (
              <option key={t} value={t}>
                {AI_TIER_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="wide">
          Lasts
          <span className="row admin-duration" style={{ flexWrap: 'nowrap' }}>
            <DurationPicker label="Lasts" days={form.days} onChange={(days) => setForm({ ...form, days })} />
          </span>
        </label>
        <label>
          Devices
          <select value={form.maxDevices} onChange={(e) => setForm({ ...form, maxDevices: Number(e.target.value) })}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          Uses per code
          <input type="number" min={1} max={1000} value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: Math.max(1, Number(e.target.value) || 1) })} />
        </label>
        <label>
          Code works until (optional)
          <input type="date" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
        </label>
        <label className="wide">
          Note
          <input value={form.note} placeholder="e.g. Beta wave 1" onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </label>
        <button className="btn primary" disabled={busy}>
          Make {form.count} code{form.count > 1 ? 's' : ''}
        </button>
      </form>
      {error && <div className="notice error small">{error}</div>}

      {made && (
        <div className="notice stack" data-new-codes>
          <strong>
            {made.codes.length} new code{made.codes.length > 1 ? 's' : ''}. Copy or download them now: only their fingerprints are kept, so
            they can't be shown again.
          </strong>
          <pre className="admin-codes mono">{made.codes.join('\n')}</pre>
          <div className="row">
            <button
              className="btn small"
              onClick={() => navigator.clipboard.writeText(made.codes.join('\n')).then(() => setCopied(true), () => setCopied(false))}
            >
              {copied ? 'Copied' : 'Copy all'}
            </button>
            <button className="btn small" onClick={download}>
              Download CSV
            </button>
            <button className="btn small ghost" onClick={() => setMade(null)}>
              Done
            </button>
          </div>
        </div>
      )}

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Tier</th>
              <th>Lasts</th>
              <th>Devices</th>
              <th>Used</th>
              <th>Works until</th>
              <th>Note</th>
              <th>Redeemed by</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(keys ?? []).map((k) => (
              <tr key={k.id} data-key={k.hint} className={k.revoked ? 'revoked' : ''}>
                <td className="mono">…{k.hint}</td>
                <td>{TIER_NAMES[k.tier]}</td>
                <td>{k.days ? `${k.days} days` : 'Permanent'}</td>
                <td className="mono">{k.maxDevices}</td>
                <td className="mono">
                  {k.uses}/{k.maxUses}
                </td>
                <td>{k.revoked ? 'Withdrawn' : day(k.expiresAt)}</td>
                <td>{k.note ?? ''}</td>
                <td>{k.redeemedBy.join(', ')}</td>
                <td>
                  {!k.revoked && k.uses < k.maxUses && (
                    <button
                      className="btn small"
                      disabled={busy}
                      onClick={() =>
                        confirm(`Withdraw code …${k.hint}? It can't be redeemed afterwards.`) &&
                        run(async () => {
                          await api.revokeKey(k.id);
                          setKeys(await api.listKeys());
                        })
                      }
                    >
                      Withdraw
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ─── Audit log and tools ─────────────────────────────────────────────────────────────────────────────────────────

function AuditTab() {
  const [entries, setEntries] = useState<api.AuditEntry[] | null>(null);
  const { error, run } = useAction();
  useEffect(() => void run(async () => setEntries(await api.auditLog())), [run]);
  return (
    <section className="card stack" data-admin-tab="audit">
      <h2 style={{ margin: 0 }}>Audit log</h2>
      <span className="small muted">Every change made from this console, newest first.</span>
      {error && <div className="notice error small">{error}</div>}
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Action</th>
              <th>By</th>
              <th>Player</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {(entries ?? []).map((a, i) => (
              <tr key={i}>
                <td>{new Date(a.at).toLocaleString()}</td>
                <td className="mono">{a.action}</td>
                <td>{a.admin ?? '—'}</td>
                <td>{a.target ? `${a.targetPlayerNo ? formatPlayerNo(a.targetPlayerNo) + ' ' : ''}${a.target}` : ''}</td>
                <td className="mono small admin-details">{a.details ? JSON.stringify(a.details) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ToolsTab() {
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState('');
  const { busy, error, run } = useAction();
  return (
    <section className="card stack" data-admin-tab="tools">
      <h2 style={{ margin: 0 }}>Restart player numbers</h2>
      <span className="small">
        For the official launch: delete the test accounts in Supabase (Authentication → Users) first, then renumber every
        remaining confirmed account from #0001 in sign-up order. New accounts continue after the last one. Numbers that are
        given out again can't be taken back, so type RESTART to confirm.
      </span>
      <div className="row">
        <input aria-label="Type RESTART" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="RESTART" />
        <button
          className="btn danger"
          disabled={busy || typed !== 'RESTART'}
          onClick={() =>
            run(async () => {
              const n = await api.restartPlayerNumbers();
              setResult(`Renumbered ${n} account${n === 1 ? '' : 's'} from #0001.`);
              setTyped('');
            })
          }
        >
          Restart numbers
        </button>
      </div>
      {result && <span className="small">{result}</span>}
      {error && <div className="notice error small">{error}</div>}
      <h2 style={{ margin: '12px 0 0' }}>Adding another admin</h2>
      <span className="small">Run this in Supabase's SQL editor with their email; they sign out and in again afterwards.</span>
      <code className="admin-code">{MAKE_ADMIN_SQL}</code>
    </section>
  );
}
