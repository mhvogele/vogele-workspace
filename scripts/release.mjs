#!/usr/bin/env node
// Neue Version vorbereiten: prüft, erhöht die Versionsnummer, schreibt CHANGELOG-Kopf und setzt den Git-Tag.
// Aufruf: npm run release -- patch|minor|major
// Danach: git push --follow-tags  →  GitHub baut das Image (siehe docs/VERSIONIERUNG-UND-UPDATES.md)
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const kind = process.argv[2];
if (!['patch', 'minor', 'major'].includes(kind)) {
  console.error('Bitte angeben: patch, minor oder major');
  process.exit(1);
}
const sh = (c) => execSync(c, { stdio: 'inherit' });
const out = (c) => execSync(c, { encoding: 'utf8' }).trim();

if (out('git status --porcelain')) {
  console.error('Es gibt ungespeicherte Änderungen. Erst committen.');
  process.exit(1);
}
const branch = out('git rev-parse --abbrev-ref HEAD');
if (branch !== 'main') {
  console.error(`Releases nur von main (aktuell: ${branch}).`);
  process.exit(1);
}

sh('npm run check');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const [a, b, c] = pkg.version.split('.').map(Number);
const next = kind === 'major' ? `${a + 1}.0.0` : kind === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
pkg.version = next;
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
const log = readFileSync('CHANGELOG.md', 'utf8');
if (!log.includes('## [Unveröffentlicht]')) {
  console.error('CHANGELOG.md braucht einen Abschnitt „## [Unveröffentlicht]“.');
  process.exit(1);
}
writeFileSync(
  'CHANGELOG.md',
  log.replace('## [Unveröffentlicht]', `## [Unveröffentlicht]\n\n## [${next}] – ${new Date().toISOString().slice(0, 10)}`)
);
sh('npm install --package-lock-only --silent');
sh(`git commit -am "Version ${next}"`);
sh(`git tag -a v${next} -m "Version ${next}"`);
console.log(`\nVersion ${next} getaggt. Veröffentlichen mit: git push --follow-tags`);
