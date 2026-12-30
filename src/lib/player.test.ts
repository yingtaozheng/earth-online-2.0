import { describe, expect, it } from 'vitest';
import { formatPlayerNo, isGenesis, memberSince, playerTitle } from './player';

describe('player numbers', () => {
  it('pads to four digits and marks the first 1,000 as Genesis', () => {
    expect(formatPlayerNo(1)).toBe('#0001');
    expect(formatPlayerNo(12345)).toBe('#12345');
    expect(playerTitle(1)).toBe('GENESIS PLAYER #0001');
    expect(playerTitle(1000)).toBe('GENESIS PLAYER #1000');
    expect(playerTitle(1001)).toBe('PLAYER #1001');
    expect(isGenesis(0)).toBe(false);
  });

  it('reads the year the number was given', () => {
    expect(memberSince({ playerNo: 1, since: '2026-12-30T10:00:00Z' })).toBe(2026);
  });
});
