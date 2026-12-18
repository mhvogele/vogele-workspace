/* global document */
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
  env: {
    ...process.env,
    PORT: String(PORT),
    DATA_DIR: data,
    ADMIN_EMAIL: 'admin@vogele.test',
    PUBLIC_URL: BASE,
    APP_SECRET: 'e2e-geheimnis-mindestens-32-zeichen-lang'
  },
  stdio: ['ignore', 'pipe', 'inherit']
});
let setupLink = null;
server.stdout.on('data', (b) => {
  for (const line of String(b).split('\n')) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line);
      if (j.link) setupLink = j.link;
    } catch {
      /* kein JSON */
    }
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
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/.test(m.text())) errors.push('CSP: ' + m.text());
  });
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

  step('Website: Sitemap bauen');
  await page.getByRole('tab', { name: 'Website' }).click();
  await page.locator('.ws-pc', { hasText: 'Startseite' }).waitFor();
  await page.locator('.ws-bar').getByRole('button', { name: '+ Seite' }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'ws-title');
  await page.locator('#ws-title').fill('Leistungen');
  await page.locator('#ws-title').press('Enter');
  await page.locator('.ws-pc', { hasText: 'Leistungen' }).waitFor();
  await page.locator('.ws-bar').getByRole('button', { name: '+ Seite' }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'ws-title');
  await page.locator('#ws-title').fill('Kontakt');
  await page.locator('#ws-title').press('Enter');
  await page.locator('.ws-pc', { hasText: 'Kontakt' }).waitFor();
  await page.getByRole('button', { name: 'Rechtliche Seite' }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'ws-title');
  await page.locator('#ws-title').fill('Impressum');
  await page.locator('#ws-title').press('Enter');
  await page.locator('.ws-pc', { hasText: 'Impressum' }).waitFor();
  // Block auf „Leistungen“ über das Seitenpanel
  await page.getByRole('button', { name: 'Einpassen' }).click();
  await page.locator('.ws-pc', { hasText: 'Leistungen' }).locator('.ws-pch').click();
  await page.locator('.ws-side').getByRole('button', { name: '+ Block' }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'ws-label');
  await page.locator('#ws-label').fill('Hero');
  await page.locator('#ws-label').press('Enter');
  await page.locator('.ws-bk', { hasText: 'Hero' }).waitFor();
  await page.locator('.ws-side .ws-sw button[title="Petrol"]').click();
  await page.locator('.ws-side .ws-edit').click();
  await page.keyboard.type('Wir dichten ab. [Zahl bestätigen]');
  await page.locator('.ws-side').getByRole('button', { name: 'Speichern' }).click();
  await page.locator('.toast', { hasText: 'Text gespeichert' }).waitFor();
  await page.locator('.ws-bk', { hasText: 'Hero' }).locator('i.q').waitFor();
  // „Kontakt“ per Drag & Drop unter „Leistungen“ hängen
  await page.locator('.ws-side .x').click();
  await page.getByRole('button', { name: 'Einpassen' }).click();
  const src = await page.locator('.ws-pc', { hasText: 'Kontakt' }).locator('.ws-pch').boundingBox();
  const dst = await page.locator('.ws-pc', { hasText: 'Leistungen' }).locator('.ws-pch').boundingBox();
  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + src.width / 2 + 20, src.y + src.height / 2 + 10, { steps: 4 });
  await page.mouse.move(dst.x + dst.width / 2, dst.y + dst.height / 2 + 20, { steps: 12 });
  await page.mouse.up();
  await page.locator('.toast', { hasText: 'verschoben' }).waitFor();
  await page.screenshot({ path: `${OUT}/02a-sitemap.png` });
  // Textansicht
  await page.getByRole('tab', { name: 'Texte' }).click();
  await page.locator('.ws-node', { hasText: 'Leistungen' }).click();
  await page.locator('.ws-blockcard', { hasText: 'Hero' }).getByText('Wir dichten ab.').waitFor();
  await page.screenshot({ path: `${OUT}/02b-texte.png` });

  step('Notiz schreiben');
  await page.getByRole('tab', { name: 'Notizen' }).click();
  await page.getByText('Notiz schreiben …').click();
  await page.getByLabel('Titel').fill('Briefing');
  await page.locator('.nt-compose .rt-edit').click();
  await page.keyboard.type('Mehr Anfragen über die Website');
  await page.getByRole('button', { name: '☑ Checkliste' }).click();
  await page.keyboard.type('Zielgruppe klären');
  await page.locator('.nt-compose').getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.locator('.toast', { hasText: 'Notiz angelegt' }).waitFor();
  await page.locator('.nt-card', { hasText: 'Briefing' }).locator('ul.todo li', { hasText: 'Zielgruppe klären' }).waitFor();
  await page.screenshot({ path: `${OUT}/02-notizen.png` });

  step('Fragebogen bauen und öffnen');
  await page.getByRole('tab', { name: 'Fragebögen' }).click();
  await page.getByRole('button', { name: 'Neuer Fragebogen' }).click();
  await page.getByRole('button', { name: 'Leer beginnen' }).click();
  await page.locator('.qb-tile', { hasText: 'Kurze Antwort' }).click();
  await page.getByRole('textbox', { name: 'Frage', exact: true }).fill('Wie heißt Ihr Unternehmen?');
  await page.getByRole('tab', { name: 'Elemente' }).click();
  await page.locator('.qb-tile', { hasText: 'Eine Auswahl' }).click();
  await page.getByRole('textbox', { name: 'Frage', exact: true }).fill('Was ist das Ziel?');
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
  await page.locator('.module-view:not([hidden]) input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByRole('button', { name: 'V1' }).waitFor();

  step('V-SPACE anlegen');
  await page.getByRole('tab', { name: 'V-SPACE' }).click();
  await page.getByRole('button', { name: 'Neue Präsentation' }).click();
  await page.getByLabel('Thema / Projekt').fill('Markenstrategie');
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.getByText('Folien aus Bildern').waitFor();
  const frame = page.frameLocator('iframe[title="Vorschau"]');
  await frame.locator('#nextBtn').waitFor({ state: 'attached' });

  step('V-SPACE: Folien aus Bildern');
  // zwei fertig gestaltete 16:9-Folien als PNG erzeugen
  const slidePage = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const slidePng = async (title, bg) => {
    await slidePage.setContent(
      `<body style="margin:0;background:${bg};color:#fff;font:700 120px sans-serif;display:grid;place-items:center;height:100vh">${title}</body>`
    );
    return slidePage.screenshot();
  };
  const slides = [
    { name: '01_Moodboard.png', mimeType: 'image/png', buffer: await slidePng('Moodboard', '#2d3f54') },
    { name: '02_Logo-Entwurf.png', mimeType: 'image/png', buffer: await slidePng('Logo-Entwurf', '#028183') }
  ];
  await slidePage.close();
  await page.locator('.vs-drop input[type=file]').setInputFiles(slides);
  await page.getByText('2 Folien hinzugefügt und gespeichert').waitFor();
  await page.getByText('Folien (5)').waitFor();
  await page.locator('.vs-thumb').first().waitFor();
  if ((await page.locator('.vs-thumb').count()) !== 2) throw new Error('Bildfolien fehlen in der Liste');
  await frame.locator('#nextBtn').waitFor({ state: 'attached' });
  await page.screenshot({ path: `${OUT}/04-vspace-editor.png` });

  step('Kundenzugang anlegen');
  await page.getByRole('tab', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Neuer Zugang' }).click();
  await page.getByLabel('Bezeichnung').fill('GTG Marketing');
  const selects = page.locator('.modal select');
  for (let i = 0; i < (await selects.count()); i++) {
    const opts = await selects.nth(i).locator('option').allTextContents();
    await selects.nth(i).selectOption({ label: opts[opts.length - 1] });
  }
  await page.getByRole('button', { name: 'Anlegen und Link erzeugen' }).click();
  const guestLink = await page.locator('.modal input[readonly]').inputValue();
  await page.screenshot({ path: `${OUT}/05-einstellungen.png` });

  step('Kunde öffnet Link, markiert und gibt frei');
  const g = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  g.on('pageerror', (e) => errors.push(String(e)));
  g.on('console', (m) => {
    if (/Content Security Policy|Refused to/.test(m.text())) errors.push('CSP: ' + m.text());
  });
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
  step('Kunde ergänzt Text in der Website, darf die Struktur nicht ändern');
  await g.getByRole('tab', { name: 'Website' }).click();
  await g.locator('.ws-pc', { hasText: 'Leistungen' }).waitFor();
  if (await g.locator('.ws-addb').count()) throw new Error('Kunde sieht „+ Block“');
  await g.getByRole('tab', { name: 'Texte' }).click();
  await g.locator('.ws-node', { hasText: 'Leistungen' }).click();
  const ed = g.locator('.ws-blockcard', { hasText: 'Hero' }).locator('.ws-edit');
  await ed.click();
  await g.keyboard.press('End');
  await g.keyboard.type(' Seit 1980.');
  await g.locator('.ws-blockcard', { hasText: 'Hero' }).getByRole('button', { name: 'Speichern' }).click();
  await g.locator('.toast', { hasText: 'Text gespeichert' }).waitFor();
  await g.screenshot({ path: `${OUT}/06b-kunde-texte.png` });

  const tabs = await g.getByRole('tab').allTextContents();
  if (tabs.includes('Einstellungen')) throw new Error('Kunde sieht Einstellungen');

  step('Fragebogen öffentlich ausfüllen');
  const anon = await (await browser.newContext()).newPage();
  anon.on('pageerror', (e) => errors.push(String(e)));
  anon.on('console', (m) => {
    if (/Content Security Policy|Refused to/.test(m.text())) errors.push('CSP: ' + m.text());
  });
  await anon.goto(formLink.replace(/^https?:\/\/[^/]+/, BASE));
  await anon.waitForTimeout(1500);
  await anon.screenshot({ path: `${OUT}/07-fragebogen-oeffentlich.png`, fullPage: true });
  console.log('ANON', anon.url(), formLink);
  await anon.getByLabel('Wie heißt Ihr Unternehmen?').fill('GTG');
  await anon.getByRole('radio', { name: 'Option 1' }).check();
  await anon.getByText('Ich bin damit einverstanden').click();
  await anon.getByRole('button', { name: 'Absenden' }).click();
  await anon.getByText('Vielen Dank').waitFor();

  step('Antwort kommt an');
  await page.goto(`${BASE}/p/${slug}/questionnaires`);
  await page.getByText('1 Antworten').waitFor();

  step('Glocke zeigt Freigabe, Kundentext und Antwort; Klick führt hin');
  const bell = page.locator('.bell-btn');
  await page.waitForFunction(() => /neu/.test(document.querySelector('.bell-btn')?.getAttribute('aria-label') ?? ''), null, {
    timeout: 35_000
  });
  await bell.click();
  await page.locator('.bell-item', { hasText: 'wurde freigegeben' }).waitFor();
  await page.locator('.bell-item', { hasText: 'Neue Antwort' }).waitFor();
  await page.screenshot({ path: path.join(OUT, 'glocke.png') });
  await page.locator('.bell-item', { hasText: 'wurde freigegeben' }).click();
  await page.waitForURL(/\/approvals\//);
  await page.goto(`${BASE}/konto#benachrichtigungen`);
  await page.getByRole('checkbox', { name: /Freigabe erteilt.*im Workspace/ }).waitFor();
  await page.goto(`${BASE}/admin`);
  await page.getByText('E-Mail-Versand').waitFor();

  step('Kundenportal: Zugang aufnehmen, Kunde richtet Passwort ein, sieht Neues und öffnet das Projekt');
  await page.goto(`${BASE}/p/${slug}/einstellungen`);
  await page.getByRole('button', { name: 'Ins Kundenportal' }).first().click();
  await page.getByLabel('E-Mail des Kunden').fill('erika@kunde.test');
  await page.getByRole('button', { name: 'Aufnehmen' }).click();
  const invite = await page.locator('.modal input[readonly]').inputValue();
  await page.getByRole('button', { name: 'Fertig' }).click();
  await page.getByText('Portal: Einladung offen').waitFor();
  const kc = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const k = await kc.newPage();
  k.on('pageerror', (e) => errors.push(String(e)));
  await k.goto(invite);
  await k.getByLabel('Neues Passwort').fill('kunden-passwort-123');
  await k.getByLabel('Passwort wiederholen').fill('kunden-passwort-123');
  await k.getByRole('button', { name: 'Speichern und anmelden' }).click();
  await k.getByRole('heading', { name: 'Ihre Projekte' }).waitFor();
  await k.locator('.portal-card').first().waitFor();
  await k.screenshot({ path: path.join(OUT, 'portal.png') });
  await k.getByRole('button', { name: 'Öffnen' }).first().click();
  await k.waitForURL(/\/p\//);
  await k.getByRole('link', { name: 'Alle Projekte' }).click();
  await k.getByRole('heading', { name: 'Ihre Projekte' }).waitFor();
  await k.getByRole('button', { name: 'Abmelden' }).click();
  await k.waitForURL(/\/login/);
  await k.getByLabel('E-Mail').fill('erika@kunde.test');
  await k.getByLabel('Passwort').fill('kunden-passwort-123');
  await k.getByRole('button', { name: 'Anmelden' }).click();
  await k.getByRole('heading', { name: 'Ihre Projekte' }).waitFor();

  if (errors.length) throw new Error('Fehler im Browser:\n' + errors.join('\n'));
  console.log('✓ Durchstich erfolgreich');
} finally {
  await browser.close();
  server.kill();
  rmSync(data, { recursive: true, force: true });
}
