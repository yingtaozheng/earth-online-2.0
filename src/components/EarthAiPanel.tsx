import { AI_TIER_NAMES, MODEL_NAMES, formatReset, usageLines } from '../lib/hostedAi';
import { GUEST, useAiUsage } from '../state/aiUsage';
import { useSync } from '../state/sync';
import { t as tr } from '../i18n';

/** Settings → Game Master AI → Earth Online AI: no key, and this tier's allowance (a guest's when signed out). */
export function EarthAiPanel() {
  const { user } = useSync();
  const usage = useAiUsage(user?.id ?? GUEST);

  return (
    <div className="stack earth-ai" data-earth-ai={user ? 'signed-in' : 'guest'}>
      <div className="spread">
        <strong>{tr("Earth Online AI")}</strong>
        <span className="chip good">{user ? tr("● Ready") : tr("● Ready as a guest")}</span>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        {tr("No API key needed: Earth Online pays for it, within a weekly allowance that depends on your tier. Your weekly text goes through Earth Online's server to OpenAI to be scored. We don't store it; OpenAI may keep it for up to 30 days to check for abuse and doesn't use it for training.")}
      </p>
      {!user && (
        <div className="notice small">
          {tr("Without signing in you use it as a guest, with a small weekly allowance (shown here after your first request). Sign in under")}{' '}
          <strong>{tr("Sync between devices")}</strong>{tr(" above for a bigger free allowance, or pick one of the services below with your own key.")}
        </div>
      )}
      {usage && (
        <>
          <div className="row small">
            <span className={`chip tier-chip ${usage.tier !== 'free' && usage.tier !== 'guest' ? 'paid' : ''}`}>{tr(AI_TIER_NAMES[usage.tier])}</span>
            <span className="muted">
              {MODEL_NAMES[usage.model] ?? usage.model}{tr(" · notes up to ")}{usage.chars.toLocaleString()}{tr(" characters")}
            </span>
          </div>
          <ul className="small earth-ai-usage">
            {usageLines(usage).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {usage.used.checkin >= usage.limits.checkin && usage.nextFree.checkin && (
            <span className="small muted">{tr("Your next check-in frees up on ")}{formatReset(usage.nextFree.checkin)}.</span>
          )}
          {usage.deviceWaiting && (
            <div className="notice small">{tr("Your membership is in use on your other devices, so this one gets the Free allowance.")}</div>
          )}
          {usage.costCapReached && <div className="notice small">{tr("You've reached this month's allowance. It resets on the 1st.")}</div>}
          {usage.sitePaused && <div className="notice small">{tr("Earth Online AI is paused for the rest of today (UTC). Your own key still works.")}</div>}
          {usage.blocked && <div className="notice error small">{tr("Earth Online AI is turned off for this account.")}</div>}
          {!usage.enabled && <div className="notice small">{tr("Earth Online AI is switched off at the moment.")}</div>}
        </>
      )}
    </div>
  );
}
