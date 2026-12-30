// Prints the CHANGELOG.md section for one version, for the GitHub release notes.
// Usage: node scripts/release-notes.mjs 1.2.0
import { readFileSync } from 'node:fs';

const version = process.argv[2];
if (!version) throw new Error('Usage: node scripts/release-notes.mjs <version>');
const lines = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').split('\n');
const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
if (start === -1) throw new Error(`CHANGELOG.md has no "## [${version}]" section`);
const rest = lines.slice(start + 1);
const end = rest.findIndex((l) => l.startsWith('## [') || /^\[[^\]]+\]: /.test(l));
const notes = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
if (!notes) throw new Error(`The "## [${version}]" section of CHANGELOG.md is empty`);
console.log(notes);
