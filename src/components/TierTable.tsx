import { GUEST_EARTH, TIER_RULES, ownKeyTier } from '../data/tiers';
import { PUBLIC_TIERS, TIER_NAMES, type Tier } from '../lib/membership';
import { useMembership } from '../state/membership';
import { useSync } from '../state/sync';

const limitText = (n: number | null) => (n === null ? 'No limit' : String(n));

const ROWS: { label: string; cell: (t: Tier) => string }[] = [
  { label: 'How to get it', cell: (t) => TIER_RULES[t].howToGet },
  { label: 'Earth Online AI: check-ins / 7 days', cell: (t) => String(TIER_RULES[t].earth.checkin) },
  { label: 'Earth Online AI: quest suggestions / 7 days', cell: (t) => String(TIER_RULES[t].earth.quests) },
  { label: 'Earth Online AI: note length', cell: (t) => `${TIER_RULES[t].earth.chars.toLocaleString()} characters` },
  { label: 'Earth Online AI: model', cell: (t) => TIER_RULES[t].earth.model },
  { label: 'Own API key: check-ins / 7 days', cell: (t) => limitText(TIER_RULES[t].ownKey.checkin) },
  { label: 'Own API key: quest suggestions / 7 days', cell: (t) => limitText(TIER_RULES[t].ownKey.quests) },
  { label: 'Score it yourself', cell: () => 'No limit' },
];

/** Settings → Tiers: what every tier gets, from data/tiers.ts, with the player's own tier marked. */
export function TierTable() {
  const { user } = useSync();
  const membership = useMembership(user?.id ?? null);
  const mine = ownKeyTier(membership);

  return (
    <section className="card stack" id="tiers" data-tier-table>
      <h2 style={{ margin: 0 }}>📋 Tiers</h2>
      <span className="small muted">
        What each tier gets. You're on <strong>{TIER_NAMES[mine]}</strong>
        {user ? '' : ' (not signed in)'}.
      </span>
      <div className="table-wrap">
        <table className="tier-table">
          <thead>
            <tr>
              <td />
              {PUBLIC_TIERS.map((t) => (
                <th key={t} scope="col" aria-current={t === mine ? 'true' : undefined} className={t === mine ? 'mine' : undefined}>
                  {TIER_NAMES[t]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {PUBLIC_TIERS.map((t) => (
                  <td key={t} className={t === mine ? 'mine' : undefined}>
                    {r.cell(t)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <span className="small muted">
        Not signed in, Earth Online AI works as a guest: {GUEST_EARTH.checkin} check-in and {GUEST_EARTH.quests} quest
        suggestion every 7 days, notes up to {GUEST_EARTH.chars.toLocaleString()} characters. Your own key counts as Free.
        Earth Online AI allowances can change; your current one is shown in the Game Master section above. Own-key requests go
        straight to your AI company and are counted on this device.
      </span>
    </section>
  );
}
