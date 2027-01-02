import { useState } from 'react';
import { GUEST_EARTH, TIER_RULES, ownKeyTier } from '../data/tiers';
import { PASS_TITLES, PUBLIC_TIERS, TIER_NAMES, type Tier } from '../lib/membership';
import { useMembership } from '../state/membership';
import { useSync } from '../state/sync';

const EMBLEMS: Record<Tier, string> = { free: '🌱', beta: '🧪', pro: '⭐', sponsor: '🌍', developer: '🛠️' };

const TAB_NAMES: Record<Tier, string> = { free: 'Free', beta: 'Beta', pro: 'Pro', sponsor: 'Sponsor', developer: 'Developer' };

const weekly = (n: number | null, one: string, many: string) =>
  n === null ? { value: 'No limit', label: `${many} a week` } : { value: String(n), label: `${n === 1 ? one : many} a week` };

/** The pass for one tier: a coloured band, a perforation, and the numbers that differ between tiers. */
function Pass({ tier, mine }: { tier: Tier; mine: boolean }) {
  const r = TIER_RULES[tier];
  const earth = [weekly(r.earth.checkin, 'check-in', 'check-ins'), weekly(r.earth.quests, 'quest suggestion', 'quest suggestions')];
  const own = [weekly(r.ownKey.checkin, 'check-in', 'check-ins'), weekly(r.ownKey.quests, 'quest suggestion', 'quest suggestions')];
  return (
    <article className="pass" data-pass={tier} aria-current={mine ? 'true' : undefined} aria-labelledby={`pass-${tier}`}>
      <header className="pass-band">
        <span className="pass-emblem" aria-hidden="true">
          {EMBLEMS[tier]}
        </span>
        <span className="pass-title">
          <strong id={`pass-${tier}`}>{TIER_NAMES[tier]}</strong>
          <span>{PASS_TITLES[tier] ?? 'Starter pass'}</span>
        </span>
        {mine && <span className="pass-yours">Your pass</span>}
      </header>
      <div className="pass-stub">
        <p className="pass-how">How to get it: {r.howToGet.toLowerCase()}</p>
        <h3>Earth Online AI</h3>
        <dl>
          {earth.map((x) => (
            <div key={x.label}>
              <dt>{x.value}</dt>
              <dd>{x.label}</dd>
            </div>
          ))}
        </dl>
        <p className="pass-model">
          Notes up to {r.earth.chars.toLocaleString()} characters, {r.earth.model === 'Any' ? 'any model' : r.earth.model}
        </p>
        <h3>Your own API key</h3>
        <dl>
          {own.map((x) => (
            <div key={x.label}>
              <dt>{x.value}</dt>
              <dd>{x.label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </article>
  );
}

/** Settings → Tiers: every tier as a pass, from data/tiers.ts. One pass at a time on a phone, all four when wide. */
export function TierTable() {
  const { user } = useSync();
  const membership = useMembership(user?.id ?? null);
  const mine = ownKeyTier(membership);
  const [shown, setShown] = useState<Tier | null>(null);
  // A Developer (not a public tier, so it has no pass here) starts on the nearest one, Sponsor.
  const selected: Tier = shown ?? ((PUBLIC_TIERS as readonly Tier[]).includes(mine) ? mine : 'sponsor');

  return (
    <section className="card stack tiers" id="tiers" data-tier-table>
      <h2 style={{ margin: 0 }}>📋 Tiers</h2>
      <p className="small muted" style={{ margin: 0 }}>
        What each pass gets you. You're on <strong>{TIER_NAMES[mine]}</strong>
        {user ? '' : ' (not signed in)'}.
      </p>
      <div className="tiers-stage">
        <div className="tier-tabs" role="tablist" aria-label="Tiers">
          {PUBLIC_TIERS.map((t) => (
            <button
              key={t}
              role="tab"
              id={`tier-tab-${t}`}
              aria-selected={t === selected}
              aria-controls="tier-passes"
              className="tier-tab"
              data-pass={t}
              onClick={() => setShown(t)}
            >
              <span aria-hidden="true">{EMBLEMS[t]}</span>
              <span>{TAB_NAMES[t]}</span>
            </button>
          ))}
        </div>
        <div className="tier-passes" id="tier-passes" data-selected={selected}>
          {PUBLIC_TIERS.map((t) => (
            <Pass key={t} tier={t} mine={t === mine} />
          ))}
        </div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        A week here means the last 7 days. Scoring a week yourself is unlimited on every pass. Not signed in, Earth Online AI works as a guest (
        {GUEST_EARTH.checkin} check-in and {GUEST_EARTH.quests} quest suggestion per 7 days) and your own key counts as
        Free. Earth Online AI allowances can change; your current one is shown in the Game Master section above. Own-key
        requests go straight to your AI company and are counted on this device.
      </p>
    </section>
  );
}
