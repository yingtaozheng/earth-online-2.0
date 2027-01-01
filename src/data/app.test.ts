import { describe, expect, it } from 'vitest';
import pkg from '../../package.json' with { type: 'json' };
import { APP_VERSION, RELEASE_URL, VERSION_LABEL } from './app';

describe('app version', () => {
  it('is the package.json version, so the app matches its tag and release', () => {
    expect(APP_VERSION).toBe(pkg.version);
    expect(VERSION_LABEL.startsWith(`Ver ${pkg.version}`)).toBe(true);
    expect(RELEASE_URL).toBe(`./changelog.html#v${pkg.version.replace(/\./g, '-')}`);
  });
});
