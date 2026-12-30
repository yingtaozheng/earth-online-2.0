// Player numbers come from the database (supabase/migrations/20261230_player_numbers.sql): one per account,
// given when the email is confirmed, never reused (the owner can restart them once, at launch). The first 1,000 are Genesis players.

export const GENESIS_LIMIT = 1000;

export interface PlayerProfile {
  playerNo: number;
  /** When the number was given: the year shows as "Member since". */
  since: string;
}

export const isGenesis = (no: number) => no >= 1 && no <= GENESIS_LIMIT;

/** "#0007", "#12345": at least four digits. */
export const formatPlayerNo = (no: number) => `#${String(no).padStart(4, '0')}`;

/** "GENESIS PLAYER #0001" or "PLAYER #1001". */
export const playerTitle = (no: number) => `${isGenesis(no) ? 'GENESIS ' : ''}PLAYER ${formatPlayerNo(no)}`;

export const memberSince = (profile: PlayerProfile) => new Date(profile.since).getFullYear();
