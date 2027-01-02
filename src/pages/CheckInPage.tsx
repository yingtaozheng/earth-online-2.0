import { useEffect, useMemo, useState } from 'react';
import { DeltaChips, StatChip } from '../components/StatChip';
import { STATS, STAT_LIST } from '../data/defaults';
import { uid } from '../lib/id';
import { AiError } from '../lib/ai';
import { openAiLink, useAiReady } from '../state/aiReady';
import { analyzeWeek } from '../lib/gameMaster';
import { capDeltas, isTaskDone, sumDeltas } from '../lib/scoring';
import { addWeeks, toWeekId, weekLabel } from '../lib/week';
import { useGame } from '../state/store';
import type { Answer, CheckIn, FollowUpQuestion, StatChange, StatDeltas } from '../types';
import type { Tab } from '../App';
import { t as tr, dateLocale } from '../i18n';

const DRAFT_KEY = 'earth-online/draft';

const PLACEHOLDER = `Paste your week here — a calendar export, a to-do list, or just a few lines. For example:

Mon: work 9-6, gym after work (45 min)
Tue: studied Spanish 1.5h, slept late
Wed: dinner with Alex and Sam
Thu: gym, read 40 pages
Fri: movie night at home
Sat: hiked 10km, cooked meal prep
Sun: drew for 2 hours, planned next week`;

type Step = 'write' | 'review' | 'done';

interface Draft {
  mode: CheckIn['mode'];
  summary: string;
  changes: StatChange[];
  questions: FollowUpQuestion[];
  taskIds: string[];
}

export function CheckInPage({ go }: { go: (tab: Tab) => void }) {
  const { state, dispatch } = useGame();
  const thisWeek = toWeekId(new Date(), state.settings.weekStartsOn);
  const lastWeek = addWeeks(thisWeek, -1);

  const [weekId, setWeekId] = useState(thisWeek);
  const [schedule, setSchedule] = useState(() => {
    try {
      return localStorage.getItem(DRAFT_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [step, setStep] = useState<Step>('write');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [ruleCounts, setRuleCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState<StatDeltas | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, schedule);
    } catch {
      /* per-device convenience only */
    }
  }, [schedule]);

  const existing = state.checkins.find((c) => c.weekId === weekId);
  const ai = useAiReady(state.settings.ai, 'checkin');
  const tooLong = ai.maxChars !== null && schedule.length > ai.maxChars;
  const cap = state.settings.weeklyCapPerStat;

  // In manual mode the "changes" come from the rule counters.
  const changes: StatChange[] = useMemo(() => {
    if (!draft) return [];
    if (draft.mode === 'ai') return draft.changes;
    return state.rules
      .filter((r) => ruleCounts[r.id])
      .map((r) => {
        const n = ruleCounts[r.id];
        return {
          statId: r.statId,
          delta: (r.kind === 'gain' ? 1 : -1) * r.points * n,
          reason: `${r.condition}${n > 1 ? ` (×${n})` : ''}`,
        };
      });
  }, [draft, ruleCounts, state.rules]);

  const raw = useMemo(() => {
    const fromChanges = changes.map((c) => ({ [c.statId]: c.delta }) as StatDeltas);
    const fromAnswers = (draft?.questions ?? []).map((q) => {
      const a = answers[q.id];
      return (a === 'yes' ? { [q.statId]: q.yesDelta } : a === 'no' ? { [q.statId]: q.noDelta } : {}) as StatDeltas;
    });
    return sumDeltas(...fromChanges, ...fromAnswers);
  }, [changes, answers, draft]);
  const final = capDeltas(raw, cap);
  const capped = JSON.stringify(final) !== JSON.stringify(raw);

  async function askGameMaster() {
    setError('');
    setLoading(true);
    try {
      const result = await analyzeWeek(state, schedule, weekLabel(weekId), weekId);
      setDraft({ mode: 'ai', ...result, taskIds: result.completedTaskIds });
      setAnswers({});
      setStep('review');
    } catch (e) {
      setError(e instanceof AiError ? e.message : tr("Something went wrong: {0}", { 0: String(e) }));
    } finally {
      setLoading(false);
    }
  }

  function scoreManually() {
    setDraft({ mode: 'manual', summary: '', changes: [], questions: [], taskIds: [] });
    setRuleCounts({});
    setAnswers({});
    setStep('review');
  }

  function apply() {
    if (!draft) return;
    const checkin: CheckIn = {
      id: uid('ci-'),
      weekId,
      createdAt: new Date().toISOString(),
      mode: draft.mode,
      schedule,
      summary: draft.summary,
      changes,
      questions: draft.questions.map((q) => ({ ...q, answer: answers[q.id] ?? 'skip' })),
      applied: final,
    };
    dispatch({ type: 'applyCheckIn', checkin, completedTaskIds: draft.taskIds });
    setApplied(final);
    setSchedule('');
    setStep('done');
  }

  const updateChange = (index: number, delta: number) =>
    setDraft((d) =>
      d ? { ...d, changes: d.changes.map((c, i) => (i === index ? { ...c, delta } : c)).filter((c) => c.delta !== 0) } : d,
    );

  if (step === 'done' && applied) {
    return (
      <div className="card stack">
        <h2>{tr("Week recorded! 🎉")}</h2>
        <p>{tr("Your character has been updated for ")}{weekLabel(weekId)}.</p>
        <DeltaChips deltas={applied} />
        <div className="row">
          <button className="btn primary" onClick={() => go('character')}>
            {tr("View character")}
          </button>
          <button className="btn" onClick={() => go('quests')}>
            {tr("Get new quests")}
          </button>
        </div>
      </div>
    );
  }

  if (step === 'review' && draft) {
    const openTasks = state.tasks.filter((t) => !isTaskDone(t, state.ledger, weekId));
    return (
      <div className="stack">
        <div className="spread">
          <h2 style={{ margin: 0 }}>{tr("Review — ")}{weekLabel(weekId)}</h2>
          <button className="btn ghost" onClick={() => setStep('write')}>
            {tr("← Back")}
          </button>
        </div>

        {draft.mode === 'ai' && (
          <div className="gm">
            <div className="avatar" aria-hidden>
              🧙
            </div>
            <div className="bubble">
              <strong>{tr("Game Master")}</strong>
              <p style={{ margin: '4px 0 0' }}>{draft.summary || tr("I have reviewed your week.")}</p>
            </div>
          </div>
        )}

        {draft.mode === 'ai' ? (
          <div className="card">
            <h3>{tr("Stat changes found")}</h3>
            {draft.changes.length === 0 && <p className="muted">{tr("No rule was clearly triggered.")}</p>}
            {draft.changes.map((c, i) => (
              <div className="change-row" key={i}>
                <StatChip id={c.statId} />
                <span className="small">{c.reason}</span>
                <div className="stepper">
                  <button className="btn" onClick={() => updateChange(i, c.delta - 1)} aria-label={tr("Decrease")}>
                    −
                  </button>
                  <output className={c.delta > 0 ? 'good' : 'bad'}>{c.delta > 0 ? `+${c.delta}` : c.delta}</output>
                  <button className="btn" onClick={() => updateChange(i, c.delta + 1)} aria-label={tr("Increase")}>
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="card">
            <h3>{tr("Score your week")}</h3>
            <p className="small muted">{tr("Count how many times each rule happened this week.")}</p>
            {STAT_LIST.map((s) => (
              <details key={s.id} open>
                <summary>
                  <StatChip id={s.id} /> {s.name}
                </summary>
                {state.rules
                  .filter((r) => r.statId === s.id)
                  .map((r) => {
                    const n = ruleCounts[r.id] ?? 0;
                    const max = r.perOccurrence ? 14 : 1;
                    const set = (v: number) => setRuleCounts((rc) => ({ ...rc, [r.id]: Math.max(0, Math.min(max, v)) }));
                    return (
                      <div className="rule" key={r.id}>
                        <span className={`pts ${r.kind}`}>
                          {r.kind === 'gain' ? '+' : '−'}
                          {r.points}
                        </span>
                        <span className="small">{tr(r.condition)}</span>
                        {r.perOccurrence ? (
                          <div className="stepper">
                            <button className="btn" onClick={() => set(n - 1)} aria-label={tr("Fewer")}>
                              −
                            </button>
                            <output>{n}</output>
                            <button className="btn" onClick={() => set(n + 1)} aria-label={tr("More")}>
                              +
                            </button>
                          </div>
                        ) : (
                          <input type="checkbox" checked={n > 0} onChange={(e) => set(e.target.checked ? 1 : 0)} aria-label={r.condition} />
                        )}
                      </div>
                    );
                  })}
              </details>
            ))}
          </div>
        )}

        {draft.questions.length > 0 && (
          <div className="card">
            <h3>{tr("A few questions from the Game Master")}</h3>
            {draft.questions.map((q) => (
              <div className="change-row" key={q.id}>
                <StatChip id={q.statId} />
                <span>
                  {q.question}
                  <br />
                  <span className="small muted">
                    {tr("Yes ")}{q.yesDelta >= 0 ? '+' : ''}
                    {q.yesDelta}{tr(" · No ")}{q.noDelta >= 0 ? '+' : ''}
                    {q.noDelta}
                  </span>
                </span>
                <div className="row" role="group" aria-label={q.question}>
                  {(['yes', 'no', 'skip'] as const).map((a) => (
                    <button
                      key={a}
                      className={`btn small ${a}`}
                      aria-pressed={answers[q.id] === a}
                      onClick={() => setAnswers((x) => ({ ...x, [q.id]: a }))}
                    >
                      {a[0].toUpperCase() + a.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {openTasks.length > 0 && (
          <div className="card">
            <h3>{tr("Tasks completed this week")}</h3>
            {draft.mode === 'ai' && <p className="small muted">{tr("Pre-checked where the Game Master spotted them.")}</p>}
            <div className="stack" style={{ gap: 6 }}>
              {openTasks.map((t) => (
                <label className="inline" key={t.id}>
                  <input
                    type="checkbox"
                    checked={draft.taskIds.includes(t.id)}
                    onChange={(e) =>
                      setDraft((d) =>
                        d
                          ? { ...d, taskIds: e.target.checked ? [...d.taskIds, t.id] : d.taskIds.filter((id) => id !== t.id) }
                          : d,
                      )
                    }
                  />
                  <span style={{ color: 'var(--text)' }}>{tr(t.title)}</span>
                  <StatChip id={t.statId} delta={t.points} />
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="card stack" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>{tr("Result")}</h3>
          <DeltaChips deltas={final} />
          {capped && (
            <span className="small muted">{tr("Some changes were capped at ±")}{cap}{tr(" per stat per week.")}</span>
          )}
          {existing && <div className="notice small">{tr("This replaces the check-in you already made for this week.")}</div>}
          <div className="row">
            <button className="btn primary" onClick={apply}>
              {tr("Apply to character")}
            </button>
            {draft.mode === 'ai' && (
              <button className="btn" onClick={askGameMaster} disabled={loading}>
                {loading ? tr("Thinking…") : tr("Ask again")}
              </button>
            )}
          </div>
          {error && <div className="notice error small">{error}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="gm">
        <div className="avatar" aria-hidden>
          🧙
        </div>
        <div className="bubble">
          <strong>{tr("Game Master")}</strong>
          <p style={{ margin: '4px 0 0' }}>
            {tr("Greetings, ")}{state.settings.characterName}{tr(". Tell me what you did this week — I'll update your stats by the")}{' '}
            <button className="btn small ghost" style={{ padding: 0, color: 'var(--focus)' }} onClick={() => go('rules')}>
              {tr("rule book")}
            </button>{' '}
            {tr("and ask about anything you left out.")}
          </p>
        </div>
      </div>

      <div className="card stack">
        <div className="row" role="radiogroup" aria-label={tr("Which week")}>
          {[
            { id: thisWeek, label: tr("This week") },
            { id: lastWeek, label: tr("Last week") },
          ].map((w) => (
            <button key={w.id} className="btn small" role="radio" aria-checked={weekId === w.id}
              style={weekId === w.id ? { background: 'var(--accent-bg)', borderColor: 'var(--accent)' } : undefined}
              onClick={() => setWeekId(w.id)}>
              {w.label} · {weekLabel(w.id)}
              {state.checkins.some((c) => c.weekId === w.id) ? ' ✓' : ''}
            </button>
          ))}
        </div>
        {existing && (
          <div className="notice small">
            {tr("You already checked in for this week (")}{new Date(existing.createdAt).toLocaleDateString(dateLocale())}{tr("). Doing it again will replace that result.")}
          </div>
        )}
        <label>
          {tr("Your week")}
          <textarea value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder={tr(PLACEHOLDER)} />
          {ai.maxChars !== null && (
            <span className={`small ${tooLong ? 'bad' : 'muted'}`} data-char-count>
              {schedule.length.toLocaleString()} / {ai.maxChars.toLocaleString()}{tr(" characters for Earth Online AI")}
              {tooLong && tr(" (shorten it, or use your own API key)")}
            </span>
          )}
        </label>
        <div className="row">
          <button className="btn primary" disabled={!ai.ready || tooLong || !schedule.trim() || loading} onClick={askGameMaster}>
            {loading ? tr("The Game Master is reading…") : tr("Send to Game Master")}
          </button>
          <button className="btn" onClick={scoreManually}>
            {tr("Score it myself")}
          </button>
        </div>
        {!ai.ready && (
          <p className="small muted" style={{ margin: 0 }}>
            {ai.hint}{' '}
            <button className="btn small ghost" style={{ padding: 0, color: 'var(--focus)' }} onClick={() => openAiLink(ai, go)}>
              {ai.link}
            </button>{' '}
            {tr("— or score your week yourself with the rule checklist.")}
          </p>
        )}
        {ai.ownKeyNote && (
          <p className="small muted" style={{ margin: 0 }} data-own-key-note>
            {ai.ownKeyNote}
          </p>
        )}
        {error && <div className="notice error small">{error}</div>}
      </div>

      <p className="small muted">
        {tr("Stats in play: ")}{STAT_LIST.map((s) => `${s.icon} ${s.name}`).join(' · ')}{tr(". Each stat can move at most ±")}{cap}{tr(" per week. ")}{STATS.soc.icon}{tr(" Forgot to mention something? The Game Master will ask.")}
      </p>
    </div>
  );
}
