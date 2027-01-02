import { useState, type ReactNode } from 'react';
import { cloudEnabled, SIGN_IN_IN_TUTORIAL } from '../data/cloud';
import { STAT_LIST } from '../data/defaults';
import { LEGAL } from '../data/legal';
import { markTutorialSeen } from '../lib/tutorial';
import { SignIn } from '../pages/CloudSection';
import { useGame } from '../state/store';
import { useSync } from '../state/sync';
import type { Tab } from '../App';
import { Modal } from './Modal';
import { statColor } from './StatChip';
import { t as tr } from '../i18n';

interface Step {
  title: string;
  body: ReactNode;
}

/** A few screens on what the game is and how a week works. Shown once per device, skippable, replayable. */
export function Tutorial({ go, onClose }: { go: (tab: Tab) => void; onClose: () => void }) {
  const { state } = useGame();
  const { user } = useSync();
  const [index, setIndex] = useState(0);
  const cap = state.settings.weeklyCapPerStat;

  const steps: Step[] = [
    {
      title: tr("🌍 Welcome to Earth Online"),
      body: (
        <p>
          {tr("Your real life is the game. Once a week you tell the Game Master what you did, and your character's six attributes go up or down. Points you gain become XP, and levels never go down, even after a hard week.")}
        </p>
      ),
    },
    {
      title: tr("Six attributes"),
      body: (
        <ul className="tutorial-stats">
          {STAT_LIST.map((s) => (
            <li key={s.id} style={statColor(s.id)}>
              <span className="dot" aria-hidden />
              <span>
                <strong>
                  {s.icon} {s.name}
                </strong>
                <span className="small muted"> · {s.description}</span>
              </span>
            </li>
          ))}
        </ul>
      ),
    },
    {
      title: tr("🧙 The weekly check-in"),
      body: (
        <>
          <p>
            {tr("Write down what you did this week, or paste your calendar. The Game Master scores it against the rule book (the Rules tab, which you can edit), asks about anything it can't tell, and shows you every change before it counts.")}
          </p>
          <p className="small muted">
            {tr("Each attribute moves at most ±")}{cap}{tr(" per check-in, so one wild week can't swing your character.")}
          </p>
        </>
      ),
    },
    {
      title: tr("📜 Quests and achievements"),
      body: (
        <p>
          {tr("Tasks give extra points when you finish them, weekly or once. The Game Master can suggest quests aimed at your weakest attributes. Achievements unlock by themselves, with milestones when an attribute reaches 15, 20 and 30.")}
        </p>
      ),
    },
    {
      title: tr("🧙 Your Game Master"),
      body: cloudEnabled ? (
        <>
          <p>
            {tr("Scoring is done by ")}<strong>{tr("Earth Online AI")}</strong>{tr(", ready to use with no key or setup. It is free within a weekly allowance; signing in gives you a bigger one.")}
          </p>
          <p className="small muted">
            {tr("Prefer your own AI? Add your own API key for ChatGPT, Gemini or Claude in Settings; it stays on this device. You can also choose ")}<em>{tr("Score it myself")}</em>{tr(" on the Check-in page and tick the rules.")}
          </p>
          <div className="row">
            <button className="btn small" onClick={() => finish('settings')}>
              {tr("Use my own key")}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            {tr("Scoring uses an AI with ")}<strong>{tr("your own API key")}</strong>{tr(": ChatGPT, Gemini or Claude, set up in Settings. The key stays on this device.")}
          </p>
          <p className="small muted">
            {tr("No key? On the Check-in page choose ")}<em>{tr("Score it myself")}</em>{tr(" and tick the rules instead.")}
          </p>
          <div className="row">
            <button className="btn small" onClick={() => finish('settings')}>
              {tr("Set up AI in Settings")}
            </button>
          </div>
        </>
      ),
    },
  ];

  if (cloudEnabled && SIGN_IN_IN_TUTORIAL && !user) {
    steps.push({
      title: tr("☁️ Play on every device"),
      body: (
        <>
          <p>
            {tr("Sign in with your email to keep this character on your phone and computer. You can skip this and do it later in Settings.")}
          </p>
          <SignIn />
          <p className="small muted">
            {tr("By signing in you agree to the")}{' '}
            <a href={LEGAL.terms} target="_blank" rel="noopener">
              {tr("Terms of Use")}
            </a>
            {tr(". See the")}{' '}
            <a href={LEGAL.privacy} target="_blank" rel="noopener">
              {tr("Privacy Policy")}
            </a>{' '}
            {tr("for what is stored.")}
          </p>
        </>
      ),
    });
  }

  const last = index === steps.length - 1;
  const step = steps[index];

  function finish(next?: Tab) {
    markTutorialSeen();
    onClose();
    if (next) go(next);
  }

  return (
    <Modal title={step.title} onClose={() => finish()}>
      <div className="tutorial" data-step={index}>
        {step.body}
      </div>
      <div className="spread tutorial-nav">
        <span className="tutorial-dots" aria-label={tr("Step {0} of {1}", { 0: index + 1, 1: steps.length })}>
          {steps.map((s, i) => (
            <span key={s.title} className={i === index ? 'on' : ''} aria-hidden />
          ))}
        </span>
        <div className="row">
          {index > 0 ? (
            <button className="btn" onClick={() => setIndex(index - 1)}>
              {tr("Back")}
            </button>
          ) : (
            <button className="btn ghost" onClick={() => finish()}>
              {tr("Skip")}
            </button>
          )}
          {last ? (
            <>
              <button className="btn" onClick={() => finish()}>
                {tr("Look around first")}
              </button>
              <button className="btn primary" autoFocus onClick={() => finish('checkin')}>
                {tr("Start my first check-in")}
              </button>
            </>
          ) : (
            <button className="btn primary" autoFocus onClick={() => setIndex(index + 1)}>
              {tr("Next")}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
