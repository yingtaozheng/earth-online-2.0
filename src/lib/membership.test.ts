import { describe, expect, it } from 'vitest';
import { deviceLabel } from './device';
import { formatCodeInput, looksLikeCode, redeemErrorText, tierHere, type Membership } from './membership';

const base: Membership = { tier: 'pro', source: 'redeem', endsAt: null, maxDevices: 1, deviceActive: true, nextUnbindAt: null, devices: [] };

describe('license key input', () => {
  it('formats as the player types', () => {
    expect(formatCodeInput('ear')).toBe('EAR');
    expect(formatCodeInput('earth')).toBe('EARTH');
    expect(formatCodeInput('earthab')).toBe('EARTH-AB');
    expect(formatCodeInput('EARTH-ABCD-EFGH-JKMN-PQRS')).toBe('EARTH-ABCD-EFGH-JKMN');
    expect(formatCodeInput(' earth abcd efgh jkmn ')).toBe('EARTH-ABCD-EFGH-JKMN');
    expect(formatCodeInput('abcd')).toBe('EARTH-ABCD'); // pasted without the prefix
  });
  it('checks the shape', () => {
    expect(looksLikeCode('earth-abcd-efgh-jkmn')).toBe(true);
    expect(looksLikeCode('EARTH-ABCD-EFGH-JKM')).toBe(false);
    expect(looksLikeCode('EARTH-ABCD-EFGH-JKM0')).toBe(false); // 0 is never used
  });
});

describe('membership', () => {
  it('counts a paid tier only on a device that has a place', () => {
    expect(tierHere(base)).toBe('pro');
    expect(tierHere({ ...base, deviceActive: false })).toBe('free');
    expect(tierHere(null)).toBe('free');
  });
  it('explains every redeem error', () => {
    for (const e of ['email', 'locked', 'invalid', 'used', 'expired', 'revoked', 'already']) {
      expect(redeemErrorText(e)).not.toMatch(/Could not redeem/);
    }
    expect(redeemErrorText('locked', '2027-01-01T10:15:00Z')).toMatch(/Try again after/);
  });
});

describe('device label', () => {
  it('names the browser and system only', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const edge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
    expect(deviceLabel(mac)).toBe('Chrome on macOS');
    expect(deviceLabel(iphone)).toBe('Safari on iPhone');
    expect(deviceLabel(edge)).toBe('Edge on Windows');
  });
});
