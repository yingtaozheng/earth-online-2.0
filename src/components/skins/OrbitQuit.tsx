import { useEffect, useRef } from 'react';
import { EarthCanvas, easeOut, type EarthHandle, type EarthViewSpec } from './EarthCanvas';
import { GOODBYE_TITLE, goodbyeMessage, prefersReducedMotion, useQuitFlow, useSessionSummary, type QuitProps } from './shared';
import { t as tr } from '../../i18n';

/** Timeline in ms. The CSS under `.orbit.quit` uses the same numbers. */
const OUTRO_MS = 10000;
const PULL_BACK_MS = 8500;

/** Where the planet ends up: a pale blue dot above the goodbye text. */
const dotCentre = (aspect: number) => ({ x: 0, y: aspect >= 1 ? 0.3 : 0.52 });
const PALE_DOT: EarthViewSpec = (aspect) => ({ ...dotCentre(aspect), r: 0.045 });
/**
 * Close over the surface, centred on the same point, so the pull-back is a zoom about the spot
 * that becomes the dot. The game page shrinks into that spot too (`.page.away` in styles.css,
 * whose scale curve follows this 8 → 0.045 zoom over PULL_BACK_MS with easeOut).
 */
const LIFT_OFF: EarthViewSpec = (aspect) => ({ ...dotCentre(aspect), r: 8 });

/** Orbit skin goodbye: the game page shrinks into the planet as the camera pulls back and leaves Earth behind as a small blue dot. */
export function OrbitQuit({ onReturn, onScene }: QuitProps) {
  const session = useSessionSummary();
  const earth = useRef<EarthHandle>(null);
  const reduced = prefersReducedMotion();
  const done = useQuitFlow(reduced ? 5000 : OUTRO_MS);

  useEffect(() => {
    earth.current?.animateTo(PALE_DOT, PULL_BACK_MS, easeOut);
  }, []);

  return (
    <div className="orbit quit" data-screen="quit" role="dialog" aria-modal="true" aria-label={tr("Goodbye")}>
      <EarthCanvas ref={earth} initial={reduced ? PALE_DOT : LIFT_OFF} onFirstFrame={onScene} />

      <div className="orbit-center orbit-goodbye">
        <ul className="orbit-log">
          <li>
            <span>{tr("Saving progress")}</span>
            <b>{tr("OK")}</b>
          </li>
          <li>
            <span>
              {tr('Day {0}', { 0: session.day })} · {session.title}
            </span>
            <b>{tr("logged out")}</b>
          </li>
          <li>
            <span>{tr("This week")}</span>
            <b>{session.weekChange}</b>
          </li>
        </ul>

        <h1 className="orbit-title orbit-thanks">{GOODBYE_TITLE}</h1>
        <p className="orbit-message">{goodbyeMessage(session.name)}</p>

        <div className={`orbit-after ${done ? 'done' : ''}`}>
          <span className="orbit-prompt">{tr("You can close this tab now.")}</span>
          <button className="orbit-return" data-action="return" onClick={onReturn} disabled={!done}>
            {tr("Back to the game")}
          </button>
        </div>
      </div>

    </div>
  );
}
