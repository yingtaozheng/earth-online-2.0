// Logic every start/goodbye skin shares, so a skin only has to decide how things look.

import { useEffect, useRef, useState } from 'react';
import { classTitle, formatDeltas, rankTitle, weekDeltas } from '../../lib/scoring';
import { daysBetween, endOfWeek, toWeekId, weekLabel } from '../../lib/week';
import { useCharacter, useGame } from '../../state/store';

export interface StartProps {
  /** The player chose to enter: the app should mount underneath the start screen. */
  onEnter: () => void;
  /** The exit animation is over: the start screen can be removed. */
  onDone: () => void;
  /**
   * The intro is over and the player is reading the title: a good moment to
   * build the app, hidden under the start screen, so Continue has nothing heavy left to do.
   */
  onIdle?: () => void;
}

export interface QuitProps {
  onReturn: () => void;
  /**
   * The goodbye scene is on screen. Skins registered with `quitFromPage: 'zoom'` call this,
   * and the game page, still lying on top, starts shrinking away into the scene.
   */
  onScene?: () => void;
}

/** How long after the intro ends `onIdle` may run. */
const IDLE_AFTER_MS = 300;

export const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The facts both screens print: who is playing, how far along they are, and how this week is going. */
export function useSessionSummary() {
  const { state } = useGame();
  const { stats, level } = useCharacter();
  const now = new Date();
  const { weekStartsOn, startedAt, characterName } = state.settings;
  const weekId = toWeekId(now, weekStartsOn);
  const daysLeft = daysBetween(now, endOfWeek(now, weekStartsOn));
  const checkedIn = state.checkins.some((c) => c.weekId === weekId);
  return {
    name: characterName,
    title: `Lv ${level} ${rankTitle(level)} ${classTitle(stats)}`,
    day: daysBetween(new Date(startedAt), now) + 1,
    week: weekLabel(weekId),
    weekStatus: checkedIn ? 'checked in' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`,
    weekChange: formatDeltas(weekDeltas(state.ledger, weekId)),
  };
}

/**
 * Start-screen flow: an intro that ends by itself after `introMs` or when
 * skipped, then one `enter()` that can only fire once. Enter on the keyboard
 * starts the game at any point, wherever the focus is; any other key skips the intro.
 * Shortly after the intro ends, `onIdle` runs once the browser has a quiet moment.
 */
export function useStartFlow(introMs: number, onEnter: () => void, onIdle?: () => void) {
  const [ready, setReady] = useState(prefersReducedMotion);
  const [leaving, setLeaving] = useState(false);
  const entered = useRef(false);
  const idle = useRef(onIdle);
  useEffect(() => {
    idle.current = onIdle;
  });

  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), introMs);
    return () => clearTimeout(timer);
  }, [ready, introMs]);

  useEffect(() => {
    if (!ready) return;
    let handle = 0;
    const run = () => idle.current?.();
    // Wait for the entrance animations to settle, then for an idle moment (Safari has no requestIdleCallback).
    const timer = setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') handle = window.requestIdleCallback(run, { timeout: 1000 });
      else run();
    }, IDLE_AFTER_MS);
    return () => {
      clearTimeout(timer);
      if (handle) window.cancelIdleCallback(handle);
    };
  }, [ready]);

  const skip = () => setReady(true);
  const enter = () => {
    if (entered.current) return;
    entered.current = true;
    setReady(true);
    setLeaving(true);
    onEnter();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        enter();
      } else if (!['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) {
        skip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return { ready, leaving, skip, enter };
}

/**
 * Goodbye flow: after `outroMs` the screen is "done" and the page tries to
 * close itself. Browsers only allow that for an installed app window, so in an
 * ordinary tab the screen stays up and the skin shows a way back.
 */
export function useQuitFlow(outroMs: number): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDone(true);
      window.close();
    }, outroMs);
    return () => clearTimeout(timer);
  }, [outroMs]);
  return done;
}

export const GOODBYE_TITLE = 'Thank you for playing';
export const goodbyeMessage = (name: string) =>
  `The server never shuts down, ${name}. Every hour out there still counts, so go and earn it. See you at the next weekly reset.`;
