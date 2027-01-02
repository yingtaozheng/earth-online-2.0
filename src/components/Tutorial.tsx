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
      title: '🌍 Welcome to Earth Online',
      body: (
        <p>
          Your real life is the game. Once a week you tell the Game Master what you did, and your character's six
          attributes go up or down. Points you gain become XP, and levels never go down, even after a hard week.
        </p>
      ),
    },
    {
      title: 'Six attributes',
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
      title: '🧙 The weekly check-in',
      body: (
        <>
          <p>
            Write down what you did this week, or paste your calendar. The Game Master scores it against the rule book
            (the Rules tab, which you can edit), asks about anything it can't tell, and shows you every change before
            it counts.
          </p>
          <p className="small muted">
            Each attribute moves at most ±{cap} per check-in, so one wild week can't swing your character.
          </p>
        </>
      ),
    },
    {
      title: '📜 Quests and achievements',
      body: (
        <p>
          Tasks give extra points when you finish them, weekly or once. The Game Master can suggest quests aimed at
          your weakest attributes. Achievements unlock by themselves, with milestones when an attribute reaches 15, 20
          and 30.
        </p>
      ),
    },
    {
      title: '🧙 Your Game Master',
      body: cloudEnabled ? (
        <>
          <p>
            Scoring is done by <strong>Earth Online AI</strong>, ready to use with no key or setup. It is free within a
            weekly allowance; signing in gives you a bigger one.
          </p>
          <p className="small muted">
            Prefer your own AI? Add your own API key for ChatGPT, Gemini or Claude in Settings; it stays on this device.
            You can also choose <em>Score it myself</em> on the Check-in page and tick the rules.
          </p>
          <div className="row">
            <button className="btn small" onClick={() => finish('settings')}>
              Use my own key
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Scoring uses an AI with <strong>your own API key</strong>: ChatGPT, Gemini or Claude, set up in Settings.
            The key stays on this device.
          </p>
          <p className="small muted">
            No key? On the Check-in page choose <em>Score it myself</em> and tick the rules instead.
          </p>
          <div className="row">
            <button className="btn small" onClick={() => finish('settings')}>
              Set up AI in Settings
            </button>
          </div>
        </>
      ),
    },
  ];

  if (cloudEnabled && SIGN_IN_IN_TUTORIAL && !user) {
    steps.push({
      title: '☁️ Play on every device',
      body: (
        <>
          <p>
            Sign in with your email to keep this character on your phone and computer. You can skip this and do it
            later in Settings.
          </p>
          <SignIn />
          <p className="small muted">
            By signing in you agree to the{' '}
            <a href={LEGAL.terms} target="_blank" rel="noopener">
              Terms of Use
            </a>
            . See the{' '}
            <a href={LEGAL.privacy} target="_blank" rel="noopener">
              Privacy Policy
            </a>{' '}
            for what is stored.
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
        <span className="tutorial-dots" aria-label={`Step ${index + 1} of ${steps.length}`}>
          {steps.map((s, i) => (
            <span key={s.title} className={i === index ? 'on' : ''} aria-hidden />
          ))}
        </span>
        <div className="row">
          {index > 0 ? (
            <button className="btn" onClick={() => setIndex(index - 1)}>
              Back
            </button>
          ) : (
            <button className="btn ghost" onClick={() => finish()}>
              Skip
            </button>
          )}
          {last ? (
            <>
              <button className="btn" onClick={() => finish()}>
                Look around first
              </button>
              <button className="btn primary" autoFocus onClick={() => finish('checkin')}>
                Start my first check-in
              </button>
            </>
          ) : (
            <button className="btn primary" autoFocus onClick={() => setIndex(index + 1)}>
              Next
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
