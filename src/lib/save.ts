// Turning saves of any age or origin into a valid GameState, and stripping what must not leave the device.

import {
  SEED1_MILESTONE_IDS,
  SEED_VERSION,
  STAT_MILESTONES,
  createInitialState,
} from '../data/defaults';
import type { AiSettings, CloudSave, GameState, SkinId } from '../types';
import { AI_PROVIDER_IDS, SKIN_IDS } from '../types';
import { AI_PROVIDERS, AVAILABLE_PROVIDERS, DEFAULT_PROVIDER, RETIRED_MODELS, defaultAiSettings, isProviderId } from './ai';
import { alignWeekId } from './week';

/**
 * Week ids only match when they share a first day. After the "week starts on"
 * setting changes, this moves every stored id onto the new grid so that weekly
 * totals, streaks and the history chart keep finding their events.
 */
export function alignWeeks<T extends Pick<GameState, 'ledger' | 'checkins'> & { settings: { weekStartsOn: 0 | 1 } }>(
  state: T,
): T {
  const start = state.settings.weekStartsOn;
  const off = (weekId: string) => alignWeekId(weekId, start) !== weekId;
  if (!state.ledger.some((e) => off(e.weekId)) && !state.checkins.some((c) => off(c.weekId))) return state;
  return {
    ...state,
    ledger: state.ledger.map((e) => ({ ...e, weekId: alignWeekId(e.weekId, start) })),
    checkins: state.checkins.map((c) => ({ ...c, weekId: alignWeekId(c.weekId, start) })),
  };
}

/** Before Gemini and Claude were options, settings held a single `openaiApiKey` and `model`. */
interface LegacySettings {
  openaiApiKey?: unknown;
  model?: unknown;
}

function normalizeAi(raw: Partial<AiSettings> | undefined, legacy: LegacySettings): AiSettings {
  const ai = defaultAiSettings();
  if (typeof legacy.openaiApiKey === 'string') {
    ai.keys.openai = legacy.openaiApiKey;
    if (legacy.openaiApiKey) ai.provider = 'openai'; // those saves could only use ChatGPT
  }
  if (typeof legacy.model === 'string' && legacy.model) ai.models.openai = legacy.model;
  if (isProviderId(raw?.provider)) ai.provider = raw.provider;
  for (const id of AI_PROVIDER_IDS) {
    const key = raw?.keys?.[id];
    const model = raw?.models?.[id];
    if (typeof key === 'string') ai.keys[id] = key;
    if (typeof model === 'string' && model) ai.models[id] = model;
  }
  for (const id of AI_PROVIDER_IDS) {
    if (RETIRED_MODELS[id].includes(ai.models[id])) ai.models[id] = AI_PROVIDERS[id].defaultModel;
  }
  // A service that needs a key but has none can't answer anyway: offer Earth Online AI instead.
  if (!AVAILABLE_PROVIDERS.includes(ai.provider) || (AI_PROVIDERS[ai.provider].needsKey && !ai.keys[ai.provider])) {
    ai.provider = DEFAULT_PROVIDER;
  }
  ai.keys.earth = '';
  return ai;
}

/** Fills in anything missing from older or hand-edited save files. */
export function normalizeState(raw: unknown): GameState {
  const fresh = createInitialState();
  if (!raw || typeof raw !== 'object') return fresh;
  const s = raw as Partial<GameState>;
  let achievements = Array.isArray(s.achievements) ? s.achievements : fresh.achievements;
  // Seed 2 added the stat milestones. Older saves receive them once, so deleting one afterwards sticks.
  if ((s.seed ?? 1) < 2) {
    const have = new Set(achievements.map((a) => a.id));
    achievements = [
      ...achievements,
      ...STAT_MILESTONES.filter((a) => !have.has(a.id) && !SEED1_MILESTONE_IDS.includes(a.id)),
    ];
  }
  // The legacy fields are taken out here so an old key can never linger where exports would miss it.
  const { openaiApiKey, model, ai, ...settings } = (s.settings ?? {}) as Partial<GameState['settings']> & LegacySettings;
  return alignWeeks({
    version: 1,
    seed: SEED_VERSION,
    settings: {
      ...fresh.settings,
      ...settings,
      ai: normalizeAi(ai, { openaiApiKey, model }),
      skin: SKIN_IDS.includes(settings.skin as SkinId) ? settings.skin! : fresh.settings.skin,
    },
    baseStats: { ...fresh.baseStats, ...s.baseStats },
    rules: Array.isArray(s.rules) ? s.rules : fresh.rules,
    tasks: Array.isArray(s.tasks) ? s.tasks : fresh.tasks,
    achievements,
    ledger: Array.isArray(s.ledger) ? s.ledger : [],
    checkins: Array.isArray(s.checkins) ? s.checkins : [],
    suggestions: Array.isArray(s.suggestions) ? s.suggestions : [],
    sync: s.sync?.userId && s.sync.base && Number.isInteger(s.sync.version) ? s.sync : undefined,
  });
}

/** What a backup file contains: everything except the API keys, so it is safe to store or share. */
export function toBackup(state: GameState): GameState {
  const ai = { ...state.settings.ai, keys: defaultAiSettings().keys };
  return { ...state, settings: { ...state.settings, ai }, sync: undefined };
}

/** What cloud sync uploads. The AI choice and keys stay on the device. */
export function toCloud({ sync: _sync, settings: { ai: _ai, ...settings }, ...rest }: GameState): CloudSave {
  return { ...rest, settings };
}
