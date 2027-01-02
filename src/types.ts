// Core data model. Character stats are never stored directly: they are derived
// from `baseStats` plus every event in the `ledger` (see lib/scoring.ts).

export const STAT_IDS = ['int', 'str', 'vit', 'cre', 'soc', 'dis'] as const;
export type StatId = (typeof STAT_IDS)[number];

export type StatValues = Record<StatId, number>;
export type StatDeltas = Partial<Record<StatId, number>>;

export interface StatDef {
  id: StatId;
  name: string;
  abbr: string;
  icon: string;
  /** RPG class title earned when this is the character's highest stat. */
  classTitle: string;
  description: string;
}

export interface Rule {
  id: string;
  statId: StatId;
  kind: 'gain' | 'loss';
  condition: string;
  points: number;
  /** true → points are awarded once per occurrence (e.g. each gym session). */
  perOccurrence: boolean;
}

export type EventSource = 'checkin' | 'task' | 'achievement' | 'adjust';

export interface LedgerEvent {
  id: string;
  at: string; // ISO timestamp
  weekId: string; // see lib/week.ts
  source: EventSource;
  /** Check-in id, task id or achievement id this event came from. */
  refId?: string;
  title: string;
  deltas: StatDeltas;
}

export interface Task {
  id: string;
  title: string;
  statId: StatId;
  points: number;
  repeat: 'once' | 'weekly';
  createdAt: string;
}

export type AchievementCondition =
  | { kind: 'manual' }
  | { kind: 'checkins'; count: number }
  | { kind: 'streak'; weeks: number }
  | { kind: 'statReaches'; statId: StatId; value: number }
  /** Every stat is at least `value`: progress is the weakest stat. */
  | { kind: 'allStatsReach'; value: number }
  | { kind: 'tasksCompleted'; count: number }
  | { kind: 'level'; level: number };

export interface Achievement {
  id: string;
  title: string;
  description: string;
  icon: string;
  condition: AchievementCondition;
  reward: StatDeltas;
}

/** A task proposed by the Game Master, waiting for the player to accept or dismiss it. */
export interface QuestSuggestion {
  id: string;
  title: string;
  statId: StatId;
  points: number;
  repeat: Task['repeat'];
  reason: string;
}

export interface StatChange {
  statId: StatId;
  delta: number;
  reason: string;
}

export interface FollowUpQuestion {
  id: string;
  statId: StatId;
  question: string;
  yesDelta: number;
  noDelta: number;
}

export type Answer = 'yes' | 'no' | 'skip';

export interface CheckIn {
  id: string;
  weekId: string;
  createdAt: string;
  mode: 'ai' | 'manual';
  schedule: string;
  summary: string;
  changes: StatChange[];
  questions: (FollowUpQuestion & { answer: Answer })[];
  /** Net change actually applied after the weekly cap. */
  applied: StatDeltas;
}

/** Looks for the start and goodbye screens (see components/skins). */
export const SKIN_IDS = ['orbit', 'classic'] as const;
export type SkinId = (typeof SKIN_IDS)[number];

/** Services that can play the Game Master (see lib/ai.ts). */
/** `earth` is Earth Online AI, the hosted Game Master (no key); the others use the player's own key. */
export const AI_PROVIDER_IDS = ['earth', 'openai', 'gemini', 'claude'] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

/** Kept per device: the keys never leave it, in backups or otherwise. */
export interface AiSettings {
  provider: AiProviderId;
  keys: Record<AiProviderId, string>;
  models: Record<AiProviderId, string>;
}

export interface Settings {
  characterName: string;
  ai: AiSettings;
  /** 0 = Sunday, 1 = Monday */
  weekStartsOn: 0 | 1;
  weeklyCapPerStat: number;
  theme: 'auto' | 'light' | 'dark';
  skin: SkinId;
  startedAt: string;
  /** Set while journal encryption is on: the id of the key journals are sealed with (lib/journalCrypto.ts). */
  journalKeyId?: string;
  /** The game's language once the player picks one (synced); until then it follows the browser (i18n/index.ts). */
  language?: 'en' | 'zh';
}

export interface GameState {
  version: 1;
  /** Which batch of built-in content this save has received (see normalizeState). */
  seed: number;
  settings: Settings;
  baseStats: StatValues;
  rules: Rule[];
  tasks: Task[];
  achievements: Achievement[];
  ledger: LedgerEvent[];
  checkins: CheckIn[];
  suggestions: QuestSuggestion[];
  /** Set while this save is linked to an account. */
  sync?: SyncLink;
}

/** What is stored in the cloud: the whole save, minus the AI choice and keys, which belong to the device. */
export type CloudSave = Omit<GameState, 'settings' | 'sync'> & { settings: Omit<Settings, 'ai'> };

/** Lives inside the save so that both are always written together: a base newer than its state would look like deletions. */
export interface SyncLink {
  userId: string;
  /** Cloud version this device last saw, and what was in it. */
  version: number;
  base: CloudSave;
}
