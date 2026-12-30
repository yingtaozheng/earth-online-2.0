// The first-run tutorial is per device: someone signing in on a new device with an existing character has already
// learned the game, and a brand-new save is the only time it shows by itself.

import type { GameState } from '../types';

export const TUTORIAL_KEY = 'earth-online/tutorial';

export function tutorialSeen(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_KEY) !== null;
  } catch {
    return true; // storage blocked: never nag
  }
}

export function markTutorialSeen() {
  try {
    localStorage.setItem(TUTORIAL_KEY, new Date().toISOString());
  } catch {
    // storage blocked: nothing to remember it in
  }
}

/** Nothing played yet: no check-ins and no points from anything. */
export const isNewPlayer = (state: Pick<GameState, 'checkins' | 'ledger'>) =>
  state.checkins.length === 0 && state.ledger.length === 0;

export const shouldShowTutorial = (state: Pick<GameState, 'checkins' | 'ledger'>) => !tutorialSeen() && isNewPlayer(state);
