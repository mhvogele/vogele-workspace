/**
 * Zugriff auf das eingefrorene V-SPACE-Framework (assets/framework).
 *
 * Regel: Am Framework wird nichts geändert. Der Workspace ersetzt beim Ausliefern
 * ausschließlich den Block `const CONFIG = { … };` in index.html. Alles andere
 * (Raum, Animation, Ton, Navigation, TEAM) bleibt Byte für Byte gleich.
 * Beim Start wird die Prüfsumme der index.html mit FRAMEWORK.json verglichen.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** Ansprechpartner aus dem Framework (mit Foto). */
export interface TeamMember {
  key: string;
  name: string;
  role: string;
  email: string;
  photo: string;
}

/** Die eingefrorene Framework-Kopie: HTML vor und nach CONFIG, Dateien, Team, Version. */
export interface Framework {
  version: string;
  commit: string;
  html: string;
  /** Teil vor und nach dem CONFIG-Block */
  before: string;
  after: string;
  team: TeamMember[];
  /** relative Pfade aller mitgelieferten Dateien, z. B. audio/ambient3.mp3 */
  files: Map<string, string>;
  dir: string;
}

const START = 'const CONFIG = {';
const END = '\n};\n</script>';

/** Teilt das Framework-HTML in den Teil vor dem CONFIG-Block, den Block selbst und den Rest. */
export function splitConfig(html: string): { before: string; config: string; after: string } {
  const i = html.indexOf(START);
  if (i < 0) throw new Error('V-SPACE: CONFIG-Block nicht gefunden');
  const j = html.indexOf(END, i);
  if (j < 0) throw new Error('V-SPACE: Ende des CONFIG-Blocks nicht gefunden');
  return { before: html.slice(0, i), config: html.slice(i, j + 3), after: html.slice(j + 3) };
}

/** Lädt die Framework-Kopie und prüft die Prüfsumme. Weicht sie ab, startet das Modul nicht. */
export function loadFramework(assetsDir: string): Framework {
  const dir = path.join(assetsDir, 'framework');
  const meta = JSON.parse(readFileSync(path.join(assetsDir, 'FRAMEWORK.json'), 'utf8'));
  // Git unter Windows (core.autocrlf) macht aus LF beim Auschecken CRLF. Die Prüfsumme gilt für den
  // Inhalt, nicht für die Zeilenenden: deshalb vor dem Vergleich auf LF vereinheitlichen.
  const html = readFileSync(path.join(dir, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const sum = createHash('sha256').update(html).digest('hex');
  if (sum !== meta.indexSha256) {
    throw new Error(
      'V-SPACE: Das Framework wurde verändert (Prüfsumme passt nicht). Bitte nur über „npm run vspace:update“ aktualisieren.'
    );
  }
  const { before, after } = splitConfig(html);
  const files = new Map<string, string>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const full = path.join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.set(path.relative(dir, full).split(path.sep).join('/'), full);
    }
  };
  walk(dir);
  files.delete('index.html');
  return { version: meta.version, commit: meta.commit, html, before, after, team: parseTeam(html), files, dir };
}

/** Liest die Einträge aus `const TEAM = { kürzel: { name: "…", role: "…", … } }` */
export function parseTeam(html: string): TeamMember[] {
  const i = html.indexOf('const TEAM = {');
  const j = html.indexOf('\n};', i);
  const block = html.slice(i, j);
  const out: TeamMember[] = [];
  const re = /^\s{2}([a-z]{1,6}):\s*\{([\s\S]*?)\}\s*,?\s*$/gm;
  for (const m of block.matchAll(re)) {
    const field = (k: string) => (m[2].match(new RegExp(`${k}:\\s*"([^"]*)"`)) ?? [])[1] ?? '';
    out.push({ key: m[1], name: field('name'), role: field('role'), email: field('email'), photo: field('photo') });
  }
  return out;
}

const TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8'
};
/** MIME-Typ zu einer Dateiendung im Framework. */
export const contentType = (p: string) => TYPES[path.extname(p).toLowerCase()] ?? 'application/octet-stream';
