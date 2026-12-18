/**
 * Beispielinhalte zum Ausprobieren: `npm run demo`.
 *
 * Legt (nur wenn noch keine Projekte da sind) zwei Beispielprojekte mit Inhalten in allen
 * Modulen an und gibt Einrichtungslink und Kundenlink deutlich lesbar im Terminal aus.
 * Alles läuft über die normalen API-Routen (app.inject), also mit denselben Prüfungen wie in der Oberfläche.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { newId } from '@vw/sdk/shared';
import type { Core } from './core/core';
import { SESSION_COOKIE } from './core/auth';
import { get, run } from './db';
import { hashPassword } from './core/security';
import { issueSetupLink } from './core/routes/users';

type Res = { status: number; json: any };

function client(app: FastifyInstance, cookie: string) {
  const call = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<Res> => {
    const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { 'x-vw': '1', cookie, ...headers } });
    let json: any;
    try {
      json = r.json();
    } catch {
      json = r.body;
    }
    if (r.statusCode >= 400) throw new Error(`Beispieldaten: ${method} ${url} → ${r.statusCode} ${r.body.slice(0, 300)}`);
    return { status: r.statusCode, json };
  };
  return {
    get: (u: string) => call('GET', u).then((r) => r.json),
    post: (u: string, b: unknown = {}) => call('POST', u, b).then((r) => r.json),
    put: (u: string, b: unknown = {}) => call('PUT', u, b).then((r) => r.json),
    upload: (u: string, name: string, mime: string, data: Buffer, fields: Record<string, string> = {}) => {
      const boundary = '----vwdemo' + newId();
      const parts: Buffer[] = [];
      for (const [k, v] of Object.entries(fields))
        parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
      parts.push(
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`),
        data,
        Buffer.from(`\r\n--${boundary}--\r\n`)
      );
      return call('POST', u, Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${boundary}` }).then((r) => r.json);
    }
  };
}

/** Gibt Hinweise gut sichtbar aus (zusätzlich zum JSON-Log) */
function banner(lines: string[]) {
  const bar = '='.repeat(78);
  console.log(`\n${bar}\n${lines.join('\n')}\n${bar}\n`);
}

const DEMO_CLIENT = 'erika@nordwerk.example';
const DEMO_CLIENT_PW = 'demo-kunde-2026';

/** Legt die Beispielprojekte für `npm run demo` an (nur erfundene Kunden). */
export async function seedDemo(app: FastifyInstance, core: Core) {
  const admin = get<{ id: string; email: string; password_hash: string | null }>(
    core.db,
    `SELECT id, email, password_hash FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1`
  );
  if (!admin) throw new Error('Kein Admin vorhanden. Bitte ADMIN_EMAIL setzen.');
  const info: string[] = ['VOGELE Workspace – Beispielmodus', ''];

  // Noch kein Passwort? Dann bei jedem Start einen frischen Einrichtungslink zeigen.
  if (!admin.password_hash) {
    const link = issueSetupLink(core, admin.id);
    info.push('1. Passwort festlegen (diesen Link im Browser öffnen, nur dieser Link gilt):', `   ${link.url}`, '');
  } else {
    info.push(`1. Anmelden: ${core.config.publicUrl}  (${admin.email} und dein Passwort)`, '');
  }

  const count = get<{ c: number }>(core.db, 'SELECT COUNT(*) c FROM projects')!.c;
  if (count > 0) {
    info.push(
      'Es gibt schon Projekte, Beispiele werden nicht noch einmal angelegt.',
      'Ganz neu beginnen: Ordner "data" löschen und "npm run demo" erneut starten.'
    );
    banner(info);
    return;
  }

  const token = core.auth.createSession('user', admin.id, '127.0.0.1', 'demo');
  const c = client(app, `${SESSION_COOKIE}=${token}`);
  const placeholder = readFileSync(path.join(core.config.modulesDir, 'vspace', 'assets', 'framework', 'img', 'platzhalter.jpg'));

  // ---------------------------------------------------------------------------------
  // Projekt 1: Beispiel Website-Relaunch – alle Module mit Inhalten
  // ---------------------------------------------------------------------------------
  const p1 = await c.post('/api/projects', {
    name: 'Beispiel Website-Relaunch',
    client: 'Nordwerk Dichtungstechnik (Beispiel)',
    color: '#004c94',
    description: 'Neue Unternehmenswebsite: Sitemap, Texte, Designfreigaben und Konzeptpräsentation.',
    modules: ['website', 'notes', 'questionnaires', 'approvals', 'vspace']
  });
  const W = `/api/p/${p1.id}/m/website`;
  const site = await c.get(`${W}/site`);
  const home = site.pages[0].id;

  // Sitemap: Seiten anlegen (IDs kommen in created zurück)
  const add = async (title: string, parentId: string | null, section: 'main' | 'footer' = 'main', color = '') => {
    const r = await c.post(`${W}/ops`, { ops: [{ op: 'page.add', parentId, section, title }] });
    const id = r.created[0];
    if (color) await c.post(`${W}/ops`, { ops: [{ op: 'page.update', id, color }] });
    return id as string;
  };
  const blocks = async (pageId: string, list: [string, string, string?][]) => {
    const r = await c.post(`${W}/ops`, { ops: list.map(([label, , color]) => ({ op: 'block.add', pageId, label, color: color ?? '' })) });
    for (let i = 0; i < list.length; i++) if (list[i][1]) await c.put(`${W}/blocks/${r.created[i]}/text`, { html: list[i][1] });
  };
  await c.post(`${W}/ops`, { ops: [{ op: 'page.update', id: home, color: '#2d3f54' }] });
  const what = await add('What we do', home);
  const products = await add('Products & Applications', what);
  const automotive = await add('Automotive', products, 'main', '#004c94');
  const glazing = await add('Glazing', products, 'main', '#028183');
  const industrial = await add('Industrial', products, 'main', '#1dbd8e');
  const how = await add('How we work', home);
  const tech = await add('Technology', how);
  const eng = await add('Engineering', how);
  const ahead = await add("What's ahead", home);
  const innovation = await add('Innovation', ahead);
  const who = await add('Who we are', home);
  const career = await add('Career', home);
  const job = await add('Job page (template)', career);
  const imprint = await add('Imprint', null, 'footer');
  const privacy = await add('Data Security', null, 'footer');
  await add('Whistleblower System', null, 'footer');
  await add('T&C', null, 'footer');

  await blocks(home, [
    [
      'Hero',
      '<h6>Sealing solutions since 1980</h6><h2>Precision in every profile.</h2><p>Nordwerk develops and produces sealing systems for automotive, glazing and industrial applications – from the first sketch to series production.</p>',
      '#2d3f54'
    ],
    [
      'What we do (Teaser)',
      '<h3>Three business units, one standard</h3><ul><li>Automotive</li><li>Glazing</li><li>Industrial</li></ul>',
      '#004c94'
    ],
    [
      'Key facts',
      '<p><strong>[Zahl bestätigen] employees</strong> at sites in Germany, Hungary and Italy. Certified to IATF 16949 and ISO 14001.</p>',
      '#3c93fa'
    ],
    ['References', ''],
    ['Contact CTA', "<h3>Let's talk about your project.</h3><p>Our engineers answer within one working day.</p>", '#73cc80']
  ]);
  await blocks(what, [['Intro', '<p>Menüebene ohne eigenen Inhalt.</p>']]);
  await blocks(products, [
    ['Header', '<h2>Products & Applications</h2>'],
    ['Tiles', '<p>Three tiles linking to Automotive, Glazing and Industrial.</p>']
  ]);
  await blocks(automotive, [
    ['Header', '<h6>Automotive</h6><h2>Sealing for the next generation of vehicles</h2>', '#004c94'],
    ['Applications', '<ul><li>Door and window seals</li><li>Battery housings [Kundenfreigabe?]</li></ul>'],
    ['Contact', '']
  ]);
  await blocks(glazing, [
    ['Header', '<h2>Glazing</h2><p>Profiles for facades, windows and commercial vehicles.</p>', '#028183'],
    ['References', '']
  ]);
  await blocks(industrial, [
    ['Header', '<h2>Industrial</h2>', '#1dbd8e'],
    ['Applications', '']
  ]);
  await blocks(tech, [
    ['Header', '<h2>Technology</h2><p>Extrusion, injection moulding and finishing under one roof.</p>'],
    ['Machinery', '']
  ]);
  await blocks(eng, [
    ['Header', '<h2>Engineering</h2>'],
    ['Process', '<ol><li>Requirements</li><li>Prototype</li><li>Validation</li><li>Series</li></ol>']
  ]);
  await blocks(innovation, [['Header', '<h2>Innovation</h2><p>[Welche Projekte dürfen genannt werden?]</p>']]);
  await blocks(who, [
    ['Header', '<h2>Who we are</h2><p>Family-owned since 1980.</p>', '#2d3f54'],
    ['Locations', ''],
    ['Certificates', '<p>ISO 9001 · IATF 16949 · ISO 14001 · ISO 50001</p>']
  ]);
  await blocks(career, [
    ['Header', '<h2>Career</h2><p>Shape the future of sealing technology with us.</p>', '#73cc80'],
    ['Benefits', ''],
    ['Positions', '<p>[Welche Stellen sollen erscheinen?]</p>']
  ]);
  await blocks(job, [
    ['Job description', ''],
    ['Contact HR', '']
  ]);
  await blocks(imprint, [['Legal text', '<p>[Impressum von Nordwerk übernehmen]</p>']]);
  await blocks(privacy, [['Privacy policy', '']]);
  // Hintergrund und ein Anhang
  await c.upload(`${W}/backgrounds`, 'raum.jpg', 'image/jpeg', placeholder);
  await c.post(`${W}/ops`, { ops: [{ op: 'bg', type: 'room' }] });
  const hero = (await c.get(`${W}/site`)).blocks.find((b: any) => b.label === 'Hero');
  await c.upload(`${W}/blocks/${hero.id}/files`, 'moodbild.jpg', 'image/jpeg', placeholder);

  // Notizen
  const N = `/api/p/${p1.id}/m/notes`;
  await c.post(`${N}/notes`, {
    title: 'Briefing Relaunch',
    pinned: true,
    body: '<h2>Ziel</h2><p><strong>Mehr qualifizierte Anfragen</strong> aus Einkauf und Entwicklung.</p><h3>Zielgruppen</h3><ul><li>Einkäufer OEM und Tier 1</li><li>Architekten und Fassadenbauer</li><li>Bewerberinnen und Bewerber</li></ul><h3>Termine</h3><ul class="todo"><li class="done">Kick-off</li><li>Sitemap final: KW 2</li><li>Texte: KW 5</li><li>Go-live: [Termin offen]</li></ul>'
  });
  await c.post(`${N}/notes`, {
    title: 'Protokoll Kick-off',
    body: '<ul><li>Sprache der Website: Englisch, Deutsch folgt</li><li>Bildmaterial liefert Nordwerk bis Ende Januar</li><li>Referenzen nur nach Freigabe nennen</li></ul>'
  });
  await c.post(`${N}/notes`, {
    title: 'Kalkulation (intern)',
    internal: true,
    body: '<p>Konzept 3 Tage · Texte 5 Tage · Design 8 Tage.</p><p><em>Kunde sieht diese Notiz nicht.</em></p>'
  });

  // Fragebogen, geöffnet, mit einer Antwort
  const Q = `/api/p/${p1.id}/m/questionnaires`;
  const form = await c.post(`${Q}/forms`, {
    title: 'Website-Briefing',
    intro:
      '<p>Ein paar Fragen, damit die neue Website genau zu Ihnen passt. <strong>Dauer etwa 5 Minuten.</strong></p><p>Sie können zwischen den Seiten vor- und zurückblättern.</p>',
    consentText: 'Ich bin einverstanden, dass VOGELE meine Antworten für dieses Projekt speichert.',
    questions: [
      { id: 'q1', type: 'heading', label: 'Über Sie' },
      { id: 'q2', type: 'text', label: 'Ansprechperson', required: true },
      { id: 'q3', type: 'email', label: 'E-Mail für Rückfragen' },
      {
        id: 'q5',
        type: 'single',
        label: 'Was ist das wichtigste Ziel?',
        options: ['Mehr Anfragen', 'Bewerbungen', 'Image', 'Information für Bestandskunden'],
        required: true,
        allowOther: true
      },
      { id: 'p2', type: 'page', label: 'Ziele und Inhalte' },
      {
        id: 'q11',
        type: 'ranking',
        label: 'Bringen Sie diese Inhalte in eine Reihenfolge',
        help: '1 = am wichtigsten',
        options: ['Produkte', 'Referenzen', 'Karriere', 'Unternehmen']
      },
      {
        id: 'q6',
        type: 'multi',
        label: 'Welche Bereiche sind Ihnen wichtig?',
        options: ['Automotive', 'Glazing', 'Industrial', 'Karriere']
      },
      {
        id: 'q12',
        type: 'number',
        label: 'Wie viele offene Stellen haben Sie im Jahr etwa?',
        min: 0,
        max: 1000,
        showIf: { questionId: 'q6', anyOf: ['Karriere'] }
      },
      {
        id: 'q13',
        type: 'dropdown',
        label: 'Welches System nutzen Sie heute?',
        options: ['WordPress', 'TYPO3', 'Eigenentwicklung', 'weiß nicht']
      },
      { id: 'p3', type: 'page', label: 'Ihre jetzige Website' },
      {
        id: 'q14',
        type: 'matrix',
        label: 'Wie bewerten Sie Ihre jetzige Website?',
        rows: ['Design', 'Texte', 'Bilder', 'Auf dem Handy'],
        options: ['schlecht', 'geht so', 'gut', 'sehr gut'],
        required: true
      },
      { id: 'q7', type: 'scale', label: 'Wie zufrieden sind Sie insgesamt?', min: 1, max: 5, minLabel: 'gar nicht', maxLabel: 'sehr' },
      { id: 'q8', type: 'yesno', label: 'Gibt es aktuelle Fotos der Standorte?' },
      { id: 'q15', type: 'text', label: 'Wer kann Fotos liefern, und bis wann?', showIf: { questionId: 'q8', anyOf: ['Ja'] } },
      { id: 'p4', type: 'page', label: 'Zeitplan' },
      { id: 'q9', type: 'date', label: 'Wunschtermin für den Go-live' },
      { id: 'q10', type: 'textarea', label: 'Was sollen Besucher auf keinen Fall verpassen?' },
      {
        id: 'q16',
        type: 'nps',
        label: 'Wie wahrscheinlich ist es, dass Sie VOGELE weiterempfehlen?',
        minLabel: 'unwahrscheinlich',
        maxLabel: 'sehr wahrscheinlich'
      }
    ]
  });
  await c.post(`${Q}/forms/${form.id}/share`, { status: 'open' });
  await c.post(`${Q}/forms/${form.id}/answer`, {
    consent: true,
    answers: {
      q2: 'Beispiel-Antwort',
      q5: 'Mehr Anfragen',
      q11: ['Referenzen', 'Produkte', 'Karriere', 'Unternehmen'],
      q6: ['Automotive', 'Karriere'],
      q12: 12,
      q13: 'TYPO3',
      q14: { Design: 'geht so', Texte: 'schlecht', Bilder: 'gut', 'Auf dem Handy': 'schlecht' },
      q7: 2,
      q8: true,
      q15: 'Marketing, bis Ende Januar',
      q9: '2027-04-15',
      q10: 'Die Referenzprojekte.',
      q16: 9
    }
  });

  // Freigabe mit Version und Markierung
  const A = `/api/p/${p1.id}/m/approvals`;
  const item = await c.post(`${A}/items`, {
    title: 'Startseite – Entwurf',
    description: 'Bitte Bildsprache und Headline prüfen.',
    dueDate: '2027-01-29'
  });
  const v1 = await c.upload(`${A}/items/${item.id}/versions`, 'startseite-v1.jpg', 'image/jpeg', placeholder, { note: 'Erster Entwurf' });
  await c.post(`${A}/versions/${v1.id}/marks`, { x: 0.18, y: 0.22, w: 0.3, h: 0.18, text: 'Headline etwas größer?' });

  // V-SPACE: Konzeptpräsentation (Aufbau wie im Framework-Repo, mit Beispielinhalt)
  const V = `/api/p/${p1.id}/m/vspace`;
  const deck = await c.post(`${V}/decks`, { title: 'Website-Relaunch', clientName: 'Nordwerk Dichtungstechnik (Beispiel)', contact: 'mh' });
  await c.put(`${V}/decks/${deck.id}`, {
    title: 'Website-Relaunch',
    clientName: 'Nordwerk Dichtungstechnik (Beispiel)',
    anlass: 'Konzeptpräsentation',
    datum: '2027-01-14',
    duration: 'ca. 10 Minuten',
    contact: 'mh',
    feedbackTo: 'feedback@example.com',
    logo: '',
    stations: [
      {
        type: 'welcome',
        title: 'Willkommen',
        headline: 'Willkommen im V-SPACE',
        text: 'Auf den folgenden Stationen zeigen wir Ihnen unser Konzept für die neue Nordwerk-Website – <b>ganz in Ruhe, Schritt für Schritt.</b>'
      },
      {
        type: 'cx',
        layout: 'split',
        title: 'Ausgangspunkt',
        kicker: 'Ausgangspunkt',
        headline: 'Viel Kompetenz, wenig sichtbar',
        lead: 'Die heutige Website erzählt nur einen Bruchteil dessen, was Nordwerk kann.',
        body: [
          'Drei Geschäftsbereiche, ein Standard: <b>Präzision in jedem Profil.</b>',
          'Einkäufer, Architekten und Bewerber finden heute nicht schnell genug, was sie suchen.'
        ],
        image: 'img/platzhalter.jpg'
      },
      {
        type: 'cx',
        layout: 'text',
        title: 'Grundidee',
        kicker: 'Grundidee',
        headline: 'Eine Website, drei Wege',
        lead: 'Die zentrale Aussage lautet:',
        formula: "<span class='l'>Precision</span> <b>in every profile</b>",
        columns: true,
        body: [
          'Jeder Bereich bekommt eine eigene Einstiegsseite mit Anwendungen und Referenzen.',
          'Gemeinsam sind Technik, Qualität und die Menschen hinter Nordwerk.'
        ]
      },
      {
        type: 'cx',
        layout: 'text',
        title: 'Struktur',
        kicker: 'Struktur',
        headline: 'Klar gegliedert',
        lead: 'Fünf Bereiche in der Hauptnavigation:',
        body: ["What we do · How we work · What's ahead", 'Who we are · Career'],
        glyph: '&lt;'
      },
      {
        type: 'cx',
        layout: 'text',
        bare: true,
        claim: true,
        title: 'Claim',
        kicker: 'Claim',
        formula: "<b>Nordwerk</b> <span class='l'>–</span><br><em class='l'>precision in every profile.</em>"
      },
      {
        type: 'outro',
        title: 'Nächste Schritte',
        kicker: 'Wie es weitergeht',
        headline: "Was uns verbindet?<br><span class='lt'>Kreation.</span>",
        text: 'Als Nächstes stimmen wir die Sitemap ab und starten mit den Texten für die Startseite.'
      }
    ]
  });
  await c.post(`${V}/decks/${deck.id}/share`, { visible: true });

  // Kundenzugang
  const guest = await c.post(`/api/projects/${p1.id}/guests`, {
    label: 'Nordwerk Marketing',
    name: 'Erika Muster',
    email: DEMO_CLIENT,
    permissions: { website: 'edit', notes: 'view', questionnaires: 'comment', approvals: 'comment', vspace: 'view' }
  });

  // ---------------------------------------------------------------------------------
  // Projekt 2: V-SPACE-Vorlage aus dem Framework-Repo, unverändert
  // ---------------------------------------------------------------------------------
  const p2 = await c.post('/api/projects', {
    name: 'Bäckerei Sonnenschein – Markenstrategie',
    client: 'Bäckerei Sonnenschein (Beispiel)',
    color: '#1dbd8e',
    description: 'Erfundenes Beispiel mit der V-SPACE-Vorlage aus dem Repo und einer leeren Sitemap als Blaupause.',
    modules: ['website', 'notes', 'vspace']
  });
  const V2 = `/api/p/${p2.id}/m/vspace`;
  const d2 = await c.post(`${V2}/decks`, { title: 'Vorlage aus dem Repo', clientName: 'Bäckerei Sonnenschein', contact: 'tb' });
  await c.put(`${V2}/decks/${d2.id}`, {
    title: 'Vorlage aus dem Repo',
    clientName: 'Bäckerei Sonnenschein',
    anlass: 'Konzeptpräsentation',
    datum: '2027-02-03',
    duration: 'ca. 10 Minuten',
    contact: 'tb',
    feedbackTo: 'feedback@example.com',
    logo: '',
    stations: [
      {
        type: 'welcome',
        title: 'Willkommen',
        headline: 'Willkommen im V-SPACE',
        text: 'Auf den folgenden Stationen nehmen wir Sie mit durch unsere Gedanken & Ideen zu … – <b>ganz in Ruhe, Schritt für Schritt.</b>'
      },
      {
        type: 'cx',
        layout: 'split',
        title: 'Ausgangspunkt',
        kicker: 'Ausgangspunkt',
        headline: 'Überschrift der Folie',
        lead: 'Ein Einleitungssatz, der das Thema der Folie öffnet.',
        body: ['Erster Absatz Fließtext. <b>Wichtige Aussagen fett.</b>', 'Zweiter Absatz Fließtext.'],
        image: 'img/platzhalter.jpg'
      },
      {
        type: 'cx',
        layout: 'text',
        title: 'Grundidee',
        kicker: 'Grundidee',
        headline: 'Überschrift der Folie',
        lead: 'Die zentrale Aussage lautet:',
        formula: "<span class='l'>Aussage</span> <b>in einer Zeile</b>",
        columns: true,
        body: ['Linke Spalte Fließtext.', 'Rechte Spalte Fließtext.']
      },
      {
        type: 'cx',
        layout: 'text',
        title: 'Anwendung',
        kicker: 'Anwendung',
        headline: 'Überschrift der Folie',
        lead: 'Ein Einleitungssatz.',
        body: ['Erster Absatz Fließtext.', 'Zweiter Absatz Fließtext.'],
        glyph: '&lt;'
      },
      {
        type: 'cx',
        layout: 'text',
        bare: true,
        claim: true,
        title: 'Claim',
        kicker: 'Claim',
        formula: "<b>marke</b> <span class='l'>–</span><br><em class='l'>claim in einer zweiten Zeile.</em>"
      },
      {
        type: 'cx',
        layout: 'text',
        sideQuote: true,
        title: 'Text',
        kicker: 'Text',
        headline: 'Überschrift der Folie',
        lead: 'Ein Einleitungssatz zum folgenden Text:',
        quote: ['<b>Erste Zeile hervorgehoben.</b>', 'Absatz.', 'Absatz.', 'Absatz.']
      },
      {
        type: 'outro',
        title: 'Nächste Schritte',
        kicker: 'Wie es weitergeht',
        headline: "Was uns verbindet?<br><span class='lt'>Kreation.</span>",
        text: 'Ein kurzer Abschlusstext: wie es nach der Präsentation weitergeht.'
      }
    ]
  });
  // Kundenportal: dieselbe Kundin hat Zugang zu beiden Projekten, festes Demo-Passwort
  const guest2 = await c.post(`/api/projects/${p2.id}/guests`, {
    label: 'Bäckerei',
    name: 'Erika Muster',
    email: DEMO_CLIENT,
    permissions: { notes: 'view', vspace: 'view' }
  });
  await c.post(`/api/projects/${p1.id}/guests/${guest.guest.id}/portal`, {});
  await c.post(`/api/projects/${p2.id}/guests/${guest2.guest.id}/portal`, {});
  run(
    core.db,
    'UPDATE clients SET password_hash = ?, name = ?, setup_token_hash = NULL WHERE email = ?',
    hashPassword(DEMO_CLIENT_PW),
    'Erika Muster',
    DEMO_CLIENT
  );

  await c.post(`/api/p/${p2.id}/m/notes/notes`, {
    title: 'Hinweis',
    pinned: true,
    body: 'Dieses Projekt ist erfunden. Die Präsentation ist die Vorlage aus dem V-SPACE-Repo. Die Website ist leer: Unter „Website“ → „Struktur übernehmen“ lässt sich die Sitemap aus dem Beispiel-Website-Projekt kopieren.'
  });

  core.auth.destroySession(token);
  info.push(
    '2. Beispielprojekte angelegt:',
    '   - Beispiel Website-Relaunch (Sitemap mit Texten, Notizen, Fragebogen, Freigabe, V-SPACE)',
    '   - Bäckerei Sonnenschein (V-SPACE-Vorlage aus dem Repo, leere Sitemap)',
    '',
    '3. Kundensicht testen (am besten in einem privaten Browserfenster):',
    `   ${guest.link}`,
    '',
    '4. Kundenportal (alle Projekte einer Kundin): unter /login anmelden mit',
    `   ${DEMO_CLIENT} / ${DEMO_CLIENT_PW}   (nur für die Demo)`
  );
  banner(info);
}

/**
 * Normaler Start: Hat der erste Admin noch kein Passwort (Link verloren, Neustart), einen frischen
 * Einrichtungslink ausgeben. Sonst käme man ohne Datenbank-Eingriff nicht mehr hinein.
 */
export function remindSetup(core: Core, justCreated: boolean) {
  if (justCreated) return;
  const admin = get<{ id: string; email: string }>(
    core.db,
    `SELECT id, email FROM users WHERE role = 'admin' AND active = 1 AND password_hash IS NULL ORDER BY created_at LIMIT 1`
  );
  const anyReady = get<{ c: number }>(core.db, `SELECT COUNT(*) c FROM users WHERE role = 'admin' AND password_hash IS NOT NULL`)!.c;
  if (!admin || anyReady) return;
  const link = issueSetupLink(core, admin.id);
  core.log('Admin hat noch kein Passwort. Neuer Einrichtungslink (7 Tage gültig):', { email: admin.email, link: link.url });
  banner(['Passwort für ' + admin.email + ' festlegen:', `   ${link.url}`]);
}
