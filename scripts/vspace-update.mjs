#!/usr/bin/env node
// Übernimmt eine neue Version des V-SPACE-Frameworks in den Workspace.
// Aufruf: npm run vspace:update -- ../v-space-framework
//
// Kopiert praesentation/ (index.html, audio, fog, outro, img/team, img/platzhalter.jpg)
// nach modules/vspace/assets/framework und schreibt FRAMEWORK.json mit Version und Prüfsumme.
// Danach: npm test (prüft u. a., dass CONFIG-Block und TEAM gefunden werden) und committen.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const src = process.argv[2];
if (!src) {
  console.error('Pfad zum v-space-framework fehlt: npm run vspace:update -- ../v-space-framework');
  process.exit(1);
}
const from = path.resolve(src, 'praesentation');
const to = path.resolve('modules/vspace/assets/framework');
if (!existsSync(path.join(from, 'index.html'))) {
  console.error(`Keine Präsentation gefunden unter ${from}`);
  process.exit(1);
}

const html = readFileSync(path.join(from, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
if (!html.includes('const CONFIG = {') || !html.includes('\n};\n</script>')) {
  console.error('CONFIG-Block nicht gefunden – Framework-Format geändert? Abbruch.');
  process.exit(1);
}
if (!html.includes('const TEAM = {')) {
  console.error('TEAM-Block nicht gefunden. Abbruch.');
  process.exit(1);
}

const git = (...a) => {
  try {
    return execFileSync('git', ['-C', path.resolve(src), ...a], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
const version = git('describe', '--tags', '--abbrev=0') || 'unbekannt';
const commit = git('rev-parse', '--short', 'HEAD') || 'unbekannt';

rmSync(to, { recursive: true, force: true });
mkdirSync(path.join(to, 'img'), { recursive: true });
for (const p of ['index.html', 'audio', 'fog', 'outro', 'img/team', 'img/platzhalter.jpg']) {
  if (existsSync(path.join(from, p))) cpSync(path.join(from, p), path.join(to, p), { recursive: true });
}
const meta = {
  name: 'V-SPACE Framework',
  version,
  source: 'github.com/mhvogele/v-space-framework (praesentation/)',
  commit,
  indexSha256: createHash('sha256').update(html).digest('hex'),
  note: 'Eingefrorene Kopie. Nicht von Hand ändern. Aktualisieren nur mit: npm run vspace:update -- <Pfad zum v-space-framework>'
};
writeFileSync(path.resolve('modules/vspace/assets/FRAMEWORK.json'), JSON.stringify(meta, null, 2) + '\n');
console.log(`V-SPACE-Framework ${version} (${commit}) übernommen. Jetzt: npm test, dann committen.`);
