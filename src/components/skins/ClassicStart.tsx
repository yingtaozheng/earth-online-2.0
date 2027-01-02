import { useEffect, useRef } from 'react';
import { prefersReducedMotion, useSessionSummary, useStartFlow, type StartProps } from './shared';
import { VERSION_LABEL } from '../../data/app';
import { t as tr } from '../../i18n';

/** How long the opening animation runs before the Continue button appears. Matches the CSS delays under `.splash`. */
const INTRO_MS = 3000;
const EXIT_MS = 450;

/** Classic skin: the app icon in orbit, a title and three boot lines. */
export function ClassicStart({ onEnter, onDone, onIdle }: StartProps) {
  const session = useSessionSummary();
  const button = useRef<HTMLButtonElement>(null);
  const { ready, leaving, skip, enter } = useStartFlow(INTRO_MS, () => {
    onEnter();
    setTimeout(onDone, prefersReducedMotion() ? 0 : EXIT_MS);
  }, onIdle);

  useEffect(() => {
    if (ready) button.current?.focus();
  }, [ready]);

  return (
    <div
      className={`splash ${ready ? 'ready' : ''} ${leaving ? 'leaving' : ''}`}
      data-screen="start"
      role="dialog"
      aria-modal="true"
      aria-label={tr("Earth Online 2.0")}
      onClick={skip}
    >
      <div className="splash-stars" aria-hidden />
      <div className="splash-inner">
        <div className="splash-globe" aria-hidden>
          <span className="splash-orbit">
            <span className="splash-moon" />
          </span>
          <img src="./icon.svg" alt="" />
        </div>

        <h1 className="splash-title">
          <span>{tr("EARTH ONLINE")}</span> <span className="splash-version">2.0</span>
        </h1>
        <p className="splash-tagline">{tr("Level up your real life")}</p>
        <p className="splash-ver">{VERSION_LABEL}</p>

        <ul className="splash-boot">
          <li>
            <span>{tr("Connecting to server: Earth")}</span>
            <b>{tr("OK")}</b>
          </li>
          <li>
            <span>{tr("Loading character: ")}{session.name}</span>
            <b>{session.title}</b>
          </li>
          <li>
            <span>{tr("Week of ")}{session.week}</span>
            <b>{session.weekStatus}</b>
          </li>
        </ul>

        <div className="splash-action">
          <button
            ref={button}
            className="splash-continue"
            data-action="continue"
            onClick={enter}
            aria-disabled={!ready}
            tabIndex={ready ? 0 : -1}
          >
            {tr("Continue")}
          </button>
          <span className="splash-hint">{ready ? tr("or press Enter") : tr("Press Enter to start · tap to skip")}</span>
        </div>
      </div>
    </div>
  );
}
