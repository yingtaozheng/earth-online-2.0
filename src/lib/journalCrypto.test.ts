import { describe, expect, it } from 'vitest';
import { createInitialState } from '../data/defaults';
import type { CheckIn } from '../types';
import { decodeCode, encodeCode, hasSealed, keyFromCode, newRecoveryCode, openSave, openText, sealSave, sealText } from './journalCrypto';
import { toCloud } from './save';

const checkIn: CheckIn = {
  id: 'c1',
  weekId: '2027-01-04',
  createdAt: '2027-01-08T10:00:00Z',
  mode: 'ai',
  schedule: 'Mon: gym 45 min. Tue: therapy session.',
  summary: 'A sturdy week.',
  changes: [{ statId: 'str', delta: 2, reason: 'Gym twice' }],
  questions: [{ id: 'q1', statId: 'int', question: 'Did you read?', yesDelta: 1, noDelta: -1, answer: 'yes' }],
  applied: { str: 2 },
};

describe('journal encryption', () => {
  it('writes recovery codes as 8 groups of 4 and reads them back however they are typed', () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    const bytes = decodeCode(code)!;
    expect(encodeCode(bytes)).toBe(code);
    expect(decodeCode(code.toLowerCase().replace(/-/g, ' '))).toEqual(bytes);
    expect(decodeCode(code.replace(/1/g, 'l').replace(/0/g, 'o'))).toEqual(bytes);
    expect(decodeCode('ABCD')).toBeNull();
    expect(decodeCode(code.slice(0, -1) + 'U')).toBeNull();
  });

  it('seals text so that the same text gives the same result, and opens it again', async () => {
    const key = (await keyFromCode(newRecoveryCode()))!;
    const a = await sealText(key, 'hello');
    expect(a).toMatch(/^e1:/);
    expect(a).not.toContain('hello');
    expect(await sealText(key, 'hello')).toBe(a);
    expect(await sealText(key, 'hello!')).not.toBe(a);
    expect(await openText(key, a)).toBe('hello');
    expect(await sealText(key, '')).toBe('');
    expect(await sealText(key, a)).toBe(a); // never sealed twice
  });

  it('refuses text sealed with another key or changed on the way', async () => {
    const key = (await keyFromCode(newRecoveryCode()))!;
    const other = (await keyFromCode(newRecoveryCode()))!;
    const sealed = await sealText(key, 'secret');
    await expect(openText(other, sealed)).rejects.toThrow();
    const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA');
    await expect(openText(key, tampered)).rejects.toThrow();
  });

  it('gives the same key id for the same code, a different one for another code', async () => {
    const code = newRecoveryCode();
    expect((await keyFromCode(code))!.id).toBe((await keyFromCode(code.toLowerCase()))!.id);
    expect((await keyFromCode(code))!.id).not.toBe((await keyFromCode(newRecoveryCode()))!.id);
    expect(await keyFromCode('nope')).toBeNull();
  });

  it('seals only the journal text of a save, and opening restores it exactly', async () => {
    const key = (await keyFromCode(newRecoveryCode()))!;
    const save = { ...toCloud(createInitialState()), checkins: [checkIn] };
    const sealed = await sealSave(save, key);
    const text = JSON.stringify(sealed);
    for (const secret of ['gym 45', 'therapy', 'sturdy', 'Gym twice', 'Did you read']) expect(text).not.toContain(secret);
    expect(sealed.checkins[0]).toMatchObject({ id: 'c1', weekId: '2027-01-04', applied: { str: 2 }, changes: [{ statId: 'str', delta: 2 }] });
    expect(sealed.rules).toEqual(save.rules);
    expect(hasSealed(sealed)).toBe(true);
    expect(hasSealed(save)).toBe(false);
    expect(await openSave(sealed, key)).toEqual(save);
    expect(await sealSave(save, key)).toEqual(sealed);
  });
});
