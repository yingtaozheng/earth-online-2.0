// Entry point of changelog.html: renders CHANGELOG.md, bundled at build time, and scrolls to the version in the
// address (#v1-6-0), which is where the Settings footer links.
import changelog from '../CHANGELOG.md?raw';
import { renderChangelog } from './lib/changelog';

const root = document.getElementById('changelog')!;
root.innerHTML = renderChangelog(changelog);
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
