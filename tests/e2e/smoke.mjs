// Durchstich im echten Browser: Server starten, Admin einrichten, Projekt mit allen
// Modulen anlegen, Kundenzugang öffnen, Freigabe erteilen, Fragebogen öffentlich ausfüllen.
// Aufruf: npm run build && npm run test:e2e   (Screenshots landen in test-results/)
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.resolve('test-results');
mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(path.join(tmpdir(), 'vw-e2e-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

const server = spawn(process.execPath, ['apps/server/dist/server.js'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: data, ADMIN_EMAIL: 'admin@vogele.test', PUBLIC_URL: BASE, APP_SECRET: 'e2e-geheimnis-mindestens-32-zeichen-lang' },
  stdio: ['ignore', 'pipe', 'inherit']
});
let setupLink = null;
server.stdout.on('data', (b) => {
  for (const line of String(b).split('\n')) {
    if (!line.trim()) continue;
    try { const j = JSON.parse(line); if (j.link) setupLink = j.link; } catch { /* kein JSON */ }
  }
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50 && !setupLink; i++) await wait(100);
if (!setupLink) throw new Error('Kein Einrichtungslink im Log');

const step = (s) => console.log('•', s);
const browser = await chromium.launch();
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) errors.push('CSP: ' + m.text()); });
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Zweiter Entwurf' : undefined));

  step('Admin richtet Konto ein');
  await page.goto(setupLink.replace(/^https?:\/\/[^/]+/, BASE));
  await page.getByLabel('Name').fill('Admin');
  await page.getByLabel('Neues Passwort').first().fill('sehr-sicheres-pw-1');
  await page.getByLabel('Passwort wiederholen').fill('sehr-sicheres-pw-1');
  await page.getByRole('button', { name: 'Speichern und anmelden' }).click();
  await page.getByRole('heading', { name: 'Projekte' }).waitFor();
  await page.screenshot({ path: `${OUT}/01-dashboard-leer.png` });

  step('Projekt anlegen');
  await page.getByRole('button', { name: 'Neues Projekt' }).click();
  await page.getByLabel('Projektname').fill('Website-Relaunch');
  await page.getByRole('textbox', { name: 'Kunde' }).fill('GTG');
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByRole('heading', { name: 'Website-Relaunch' }).waitFor();
  const slug = page.url().split('/p/')[1].split('/')[0];

  step('Notiz schreiben');
  await page.getByRole('tab', { name: 'Notizen' }).click();
  await page.getByRole('button', { name: 'Neue Notiz' }).click();
  await page.getByLabel('Titel').fill('Briefing');
  await page.locator('textarea').first().fill('# Ziel\n\n**Mehr Anfragen** über die Website\n- Zielgruppe Einkauf');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.locator('.toast', { hasText: 'Gespeichert' }).waitFor();
  await page.screenshot({ path: `${OUT}/02-notizen.png` });

  step('Fragebogen bauen und öffnen');
  await page.getByRole('tab', { name: 'Fragebögen' }).click();
  await page.getByRole('button', { name: 'Neuer Fragebogen' }).click();
  await page.getByRole('button', { name: 'Leer beginnen' }).click();
  await page.getByRole('button', { name: '+ Kurze Antwort' }).click();
  await page.getByRole('textbox', { name: 'Frage', exact: true }).first().fill('Wie heißt Ihr Unternehmen?');
  await page.getByRole('button', { name: '+ Eine Auswahl' }).click();
  await page.getByRole('textbox', { name: 'Frage', exact: true }).nth(1).fill('Was ist das Ziel?');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.locator('.toast', { hasText: 'Gespeichert' }).waitFor();
  await page.screenshot({ path: `${OUT}/03-fragebogen-baukasten.png`, fullPage: true });
  await page.getByRole('tab', { name: 'Teilen' }).click();
  await page.getByRole('button', { name: 'Öffnen' }).click();
  const formLink = await page.getByLabel('Link').inputValue();

  step('Freigabe anlegen und Entwurf hochladen');
  await page.getByRole('tab', { name: 'Freigaben' }).click();
  await page.getByRole('button', { name: 'Neue Freigabe' }).click();
  await page.getByLabel('Titel').fill('Logo Variante A');
  await page.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByRole('button', { name: 'V1' }).waitFor();

  step('V-SPACE anlegen');
  await page.getByRole('tab', { name: 'V-SPACE' }).click();
  await page.getByRole('button', { name: 'Neue Präsentation' }).click();
  await page.getByLabel('Thema / Projekt').fill('Markenstrategie');
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByText('Stationen', { exact: true }).waitFor();
  const frame = page.frameLocator('iframe[title="Vorschau"]');
  await frame.locator('#nextBtn').waitFor({ state: 'attached' });
  await page.screenshot({ path: `${OUT}/04-vspace-editor.png` });

  step('Kundenzugang anlegen');
  await page.getByRole('tab', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Neuer Zugang' }).click();
  await page.getByLabel('Bezeichnung').fill('GTG Marketing');
  const selects = page.locator('.modal select');
  for (let i = 0; i < await selects.count(); i++) {
    const opts = await selects.nth(i).locator('option').allTextContents();
    await selects.nth(i).selectOption({ label: opts[opts.length - 1] });
  }
  await page.getByRole('button', { name: 'Anlegen und Link erzeugen' }).click();
  const guestLink = await page.locator('.modal input[readonly]').inputValue();
  await page.screenshot({ path: `${OUT}/05-einstellungen.png` });

  step('Kunde öffnet Link, markiert und gibt frei');
  const g = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  g.on('pageerror', (e) => errors.push(String(e)));
  g.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) errors.push('CSP: ' + m.text()); });
  await g.goto(guestLink.replace(/^https?:\/\/[^/]+/, BASE));
  await g.getByLabel('Ihr Name').fill('Erika Muster');
  await g.getByRole('button', { name: 'Projekt öffnen' }).click();
  await g.getByRole('heading', { name: 'Website-Relaunch' }).waitFor();
  await g.getByRole('tab', { name: 'Freigaben' }).click();
  await g.getByText('Logo Variante A').click();
  await g.locator('img[alt="Seite 1"]').click({ position: { x: 100, y: 60 } });
  await g.getByPlaceholder('Was soll hier anders werden?').fill('Bitte etwas größer');
  await g.getByRole('button', { name: 'Speichern' }).click();
  await g.getByText('Bitte etwas größer').waitFor();
  await g.getByText('Ich bin berechtigt').click();
  await g.getByRole('button', { name: 'Freigeben' }).click();
  await g.locator('.badge', { hasText: 'freigegeben' }).first().waitFor();
  await g.screenshot({ path: `${OUT}/06-kunde-freigabe.png` });
  const tabs = await g.getByRole('tab').allTextContents();
  if (tabs.includes('Einstellungen')) throw new Error('Kunde sieht Einstellungen');

  step('Fragebogen öffentlich ausfüllen');
  const anon = await (await browser.newContext()).newPage();
  anon.on('pageerror', (e) => errors.push(String(e)));
  anon.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) errors.push('CSP: ' + m.text()); });
  await anon.goto(formLink.replace(/^https?:\/\/[^/]+/, BASE));
  await anon.waitForTimeout(1500); await anon.screenshot({ path: `${OUT}/07-fragebogen-oeffentlich.png`, fullPage: true }); console.log('ANON', anon.url(), formLink);
  await anon.getByLabel('Wie heißt Ihr Unternehmen?').fill('GTG');
  await anon.getByLabel('Was ist das Ziel?').selectOption('Option 1');
  await anon.getByText('Ich bin damit einverstanden').click();
  await anon.getByRole('button', { name: 'Absenden' }).click();
  await anon.getByText('Vielen Dank').waitFor();

  step('Antwort kommt an');
  await page.goto(`${BASE}/p/${slug}/questionnaires`);
  await page.getByText('1 Antworten').waitFor();

  if (errors.length) throw new Error('Fehler im Browser:\n' + errors.join('\n'));
  console.log('✓ Durchstich erfolgreich');
} finally {
  await browser.close();
  server.kill();
  rmSync(data, { recursive: true, force: true });
}
