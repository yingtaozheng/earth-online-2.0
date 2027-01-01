import { describe, expect, it } from 'vitest';
import changelog from '../../CHANGELOG.md?raw';
import pkg from '../../package.json' with { type: 'json' };
import { renderChangelog, versionAnchor } from './changelog';

describe('changelog page', () => {
  it('renders released versions with anchors and leaves out Unreleased and link definitions', () => {
    const html = renderChangelog(`# Changelog

Intro.

## [Unreleased]

### Added

- Not out yet

## [1.2.0] - 2026-12-30

### Added

- A **bold** thing with \`code\` and a [link](https://example.com)
- Two <lines>

## [1.1.0] - 2026-12-01

[1.2.0]: https://github.com/x/y/compare/v1.1.0...v1.2.0
`);
    expect(html).not.toContain('Not out yet');
    expect(html).not.toContain('Intro');
    expect(html).not.toContain('compare');
    expect(html).toContain('<h2 id="v1-2-0">1.2.0 <span class="meta">2026-12-30</span></h2>');
    expect(html).toContain('<li>A <strong>bold</strong> thing with <code>code</code> and a <a href="https://example.com" target="_blank" rel="noopener">link</a></li>');
    expect(html).toContain('Two &lt;lines&gt;');
  });

  it('has a section for the version the app shows', () => {
    expect(renderChangelog(changelog)).toContain(`id="${versionAnchor(pkg.version)}"`);
  });
});
