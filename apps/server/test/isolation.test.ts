/**
 * Trennung zwischen Projekten, Konten und Kundenlinks (Testfälle T-xx, L-xx, P-06)
 * sowie Schutz gegen stilles Überschreiben (G-xx). Läuft mit allen vier Modulen.
 */
import { afterEach, describe, expect, it } from 'vitest';
import notes from '../../../modules/notes/src/server';
import questionnaires from '../../../modules/questionnaires/src/server';
import approvals from '../../../modules/approvals/src/server';
import vspace from '../../../modules/vspace/src/server';
import { project, testApp } from './helpers';
import { JPG, PNG } from './fixtures';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());

const ALL = ['notes', 'questionnaires', 'approvals', 'vspace'];
const m = (pid: string, mod: string) => `/api/p/${pid}/m/${mod}`;
const Q = [{ id: 'name', type: 'text', label: 'Name', help: '', required: true, options: [] }];

/**
 * Aufbau wie in den Testfällen: A ist Mitglied in P1, B in P2,
 * Kunde K1 hat einen Link für P1, K2 für P2. In P2 liegt je Modul ein Datensatz.
 */
async function world() {
  t = await testApp([notes, questionnaires, approvals, vspace]);
  t.user('admin@vogele.io', 'admin', 'Admin');
  t.user('a@vogele.io', 'member', 'Anna');
  t.user('b@vogele.io', 'member', 'Ben');
  const A = await t.login('a@vogele.io');
  const B = await t.login('b@vogele.io');
  const P1 = await project(A, ALL, 'Projekt eins');
  const P2 = await project(B, ALL, 'Projekt zwei');
  const perms = { notes: 'edit', questionnaires: 'comment', approvals: 'comment', vspace: 'view' };
  const K1 = await t.guest(A, P1.id, perms);
  const K2 = await t.guest(B, P2.id, perms);

  // Inhalte in P2
  const note = (await B.post(`${m(P2.id, 'notes')}/notes`, { title: 'Geheim P2', body: 'nur P2' })).json;
  const form = (await B.post(`${m(P2.id, 'questionnaires')}/forms`, { title: 'Bogen P2', questions: Q })).json;
  await B.post(`${m(P2.id, 'questionnaires')}/forms/${form.id}/share`, { status: 'open' });
  const item = (await B.post(`${m(P2.id, 'approvals')}/items`, { title: 'Logo P2' })).json;
  const version = (await B.upload(`${m(P2.id, 'approvals')}/items/${item.id}/versions`, [{ name: 'v1.png', mime: 'image/png', data: PNG }]))
    .json;
  const mark = (await K2.c.post(`${m(P2.id, 'approvals')}/versions/${version.id}/marks`, { x: 0.1, y: 0.1, text: 'Farbe?' })).json;
  const deck = (await B.post(`${m(P2.id, 'vspace')}/decks`, { title: 'Deck P2', clientName: 'Zwei GmbH' })).json;
  await B.post(`${m(P2.id, 'vspace')}/decks/${deck.id}/share`, { visible: true });
  await B.upload(`${m(P2.id, 'vspace')}/decks/${deck.id}/images`, [{ name: 'bild.jpg', mime: 'image/jpeg', data: JPG }]);
  const image = (await B.get(`${m(P2.id, 'vspace')}/decks/${deck.id}`)).json.images[0];
  const p2 = { note, form, item, version, mark, deck, image };
  for (const [k, v] of Object.entries(p2))
    if (!v?.id && !Array.isArray(v)) throw new Error(`Aufbau fehlgeschlagen: ${k} ${JSON.stringify(v)}`);
  return { A, B, P1, P2, K1: K1.c, K2: K2.c, p2 };
}

describe('Trennung zwischen Projekten', () => {
  it('T-02/T-03: Mitarbeiter ohne Mitgliedschaft bekommt 404 für fremdes Projekt und dessen Module', async () => {
    const { A, P2, p2 } = await world();
    const r = await A.get(`/api/projects/${P2.id}`);
    expect(r.status).toBe(404);
    expect(r.body).not.toContain('Projekt zwei');
    for (const url of [
      `${m(P2.id, 'notes')}/notes`,
      `${m(P2.id, 'notes')}/notes/${p2.note.id}`,
      `${m(P2.id, 'questionnaires')}/forms`,
      `${m(P2.id, 'approvals')}/items`,
      `${m(P2.id, 'vspace')}/decks`
    ]) {
      const res = await A.get(url);
      expect([403, 404]).toContain(res.status);
      expect(res.body).not.toContain('P2');
    }
  });

  it('T-06/T-07/T-09: fremde Kennungen über die eigene Projektadresse liefern 404 und ändern nichts', async () => {
    const { A, K1, P1, P2, B, p2 } = await world();
    for (const c of [A, K1]) {
      const reads = [
        `${m(P1.id, 'notes')}/notes/${p2.note.id}`,
        `${m(P1.id, 'questionnaires')}/forms/${p2.form.id}`,
        `${m(P1.id, 'approvals')}/items/${p2.item.id}`,
        `${m(P1.id, 'approvals')}/versions/${p2.version.id}/file`,
        `${m(P1.id, 'vspace')}/decks/${p2.deck.id}`,
        `${m(P1.id, 'vspace')}/decks/${p2.deck.id}/view/`,
        `${m(P1.id, 'vspace')}/decks/${p2.deck.id}/view/${p2.image.path}`
      ];
      for (const u of reads) expect((await c.get(u)).status, u).toBe(404);
    }
    // Schreiben über fremde Kennung
    const writes: [string, string, unknown][] = [
      ['PUT', `${m(P1.id, 'notes')}/notes/${p2.note.id}`, { body: 'gekapert' }],
      ['DELETE', `${m(P1.id, 'notes')}/notes/${p2.note.id}`, undefined],
      ['POST', `${m(P1.id, 'questionnaires')}/forms/${p2.form.id}/answer`, { answers: { name: 'x' }, consent: true }],
      ['POST', `${m(P1.id, 'approvals')}/versions/${p2.version.id}/marks`, { x: 0.2, y: 0.2, text: 'fremd' }],
      ['PATCH', `${m(P1.id, 'approvals')}/marks/${p2.mark.id}`, { resolved: true }],
      ['DELETE', `${m(P1.id, 'approvals')}/marks/${p2.mark.id}`, undefined],
      [
        'POST',
        `${m(P1.id, 'approvals')}/items/${p2.item.id}/decide`,
        { versionId: p2.version.id, decision: 'approved', name: 'Fremd', confirm: true }
      ]
    ];
    for (const [method, url, body] of writes) {
      const r = await K1.raw(method, url, body ?? {});
      expect(r.status, `${method} ${url}`).toBe(404);
    }
    for (const [method, url, body] of [
      ['PUT', `${m(P1.id, 'questionnaires')}/forms/${p2.form.id}`, { title: 'x', questions: Q }],
      ['DELETE', `${m(P1.id, 'questionnaires')}/forms/${p2.form.id}`, undefined],
      ['DELETE', `${m(P1.id, 'approvals')}/items/${p2.item.id}`, undefined],
      ['DELETE', `${m(P1.id, 'vspace')}/decks/${p2.deck.id}`, undefined],
      ['POST', `${m(P1.id, 'vspace')}/decks/${p2.deck.id}/duplicate`, undefined],
      ['DELETE', `${m(P1.id, 'vspace')}/decks/${p2.deck.id}/images/${p2.image.id}`, undefined]
    ] as [string, string, unknown][]) {
      const r = await A.raw(method, url, body ?? {});
      expect(r.status, `${method} ${url}`).toBe(404);
    }
    // In P2 ist alles unverändert
    expect((await B.get(`${m(P2.id, 'notes')}/notes/${p2.note.id}`)).json.body).toBe('nur P2');
    expect((await B.get(`${m(P2.id, 'approvals')}/items/${p2.item.id}`)).json.marks?.[0]?.resolved ?? false).toBe(false);
    expect((await B.get(`${m(P2.id, 'vspace')}/decks`)).json).toHaveLength(1);
    expect((await B.get(`${m(P2.id, 'questionnaires')}/forms/${p2.form.id}/responses`)).json).toHaveLength(0);
  });

  it('T-08/D-01: Dateien aus P2 sind für P1-Kunden und P1-Mitarbeiter nicht abrufbar', async () => {
    const { A, K1, K2, B, p2 } = await world();
    const url = p2.version.url as string;
    expect(url).toMatch(/^\/api\/files\//);
    expect((await K1.get(url)).status).toBe(404);
    expect((await A.get(url)).status).toBe(404);
    expect((await t.client().get(url)).status).toBe(404);
    expect((await K2.get(url)).status).toBe(200);
    expect((await B.get(url)).status).toBe(200);
  });

  it('Dateien eines abgeschalteten Moduls und Bilder nicht freigeschalteter Präsentationen bleiben verborgen', async () => {
    const { B, K2, P2, p2 } = await world();
    const img = t.core.db.prepare('SELECT file_id FROM m_vspace_images WHERE id = ?').get(p2.image.id) as { file_id: string };
    expect((await K2.get(`/api/files/${img.file_id}`)).status).toBe(200);
    await B.post(`${m(P2.id, 'vspace')}/decks/${p2.deck.id}/share`, { visible: false });
    expect((await K2.get(`/api/files/${img.file_id}`)).status).toBe(404);
    expect((await B.get(`/api/files/${img.file_id}`)).status).toBe(200);
    // Modul abschalten: auch für Mitglieder keine Dateien mehr
    await B.patch(`/api/projects/${P2.id}`, { modules: ['notes'] });
    expect((await B.get(p2.version.url)).status).toBe(404);
  });

  it('T-10: Kunde A ändert keine Notiz von Kunde B im selben Projekt', async () => {
    const { A, P1 } = await world();
    const k1a = await t.guest(A, P1.id, { notes: 'edit' });
    const k1b = await t.guest(A, P1.id, { notes: 'edit' });
    const n = (await k1b.c.post(`${m(P1.id, 'notes')}/notes`, { title: 'Von B', body: 'b' })).json;
    expect((await k1a.c.put(`${m(P1.id, 'notes')}/notes/${n.id}`, { body: 'a' })).status).toBe(403);
    expect((await k1a.c.del(`${m(P1.id, 'notes')}/notes/${n.id}`)).status).toBe(403);
    expect((await k1b.c.get(`${m(P1.id, 'notes')}/notes/${n.id}`)).json.body).toBe('b');
  });

  it('T-13/L-07: Kunden erreichen keine Verwaltung (Mitglieder, Zugänge, Protokoll, Speicher, Admin)', async () => {
    const { K1, P1 } = await world();
    const gets = [
      `/api/projects/${P1.id}/members`,
      `/api/projects/${P1.id}/guests`,
      `/api/projects/${P1.id}/audit`,
      `/api/projects/${P1.id}/storage`,
      '/api/admin/users',
      '/api/admin/settings',
      '/api/admin/audit',
      '/api/users'
    ];
    for (const u of gets) expect([401, 403, 404], u).toContain((await K1.get(u)).status);
    const writes: [string, string, unknown][] = [
      ['PATCH', `/api/projects/${P1.id}`, { name: 'Übernommen' }],
      ['DELETE', `/api/projects/${P1.id}`, { confirm: 'Projekt eins' }],
      ['PUT', `/api/projects/${P1.id}/members`, { userIds: [] }],
      ['POST', `/api/projects/${P1.id}/guests`, { label: 'Ich', permissions: { notes: 'edit' } }],
      ['POST', `/api/projects/${P1.id}/assistant`, { messages: [{ role: 'user', content: 'hi' }] }],
      ['POST', '/api/projects', { name: 'Neu' }],
      ['POST', '/api/admin/users', { email: 'x@x.de', name: 'X' }],
      ['PUT', '/api/admin/settings', { aiEnabled: true }],
      ['POST', '/api/me/password', { current: 'x', next: 'y'.repeat(12) }]
    ];
    for (const [method, url, body] of writes)
      expect([401, 403, 404], `${method} ${url}`).toContain((await K1.raw(method, url, body)).status);
    expect((await K1.get(`/api/projects/${P1.id}`)).json.project.name).toBe('Projekt eins');
  });

  it('T-14: öffentliche Links geben nur genau diesen Fragebogen bzw. diese Präsentation frei', async () => {
    const { B, P2, p2 } = await world();
    const link = (await B.post(`${m(P2.id, 'questionnaires')}/forms/${p2.form.id}/share`, { status: 'open' })).json.link as string;
    const token = link.split('/f/')[1];
    const anon = t.client();
    const f = await anon.get(`/api/public/m/questionnaires/f/${token}`);
    expect(f.status).toBe(200);
    expect(f.body).not.toContain('Projekt zwei');
    expect(f.body).not.toContain(P2.id);
    expect(Object.keys(f.json).sort()).not.toContain('responses');
    const s = (await B.post(`${m(P2.id, 'vspace')}/decks/${p2.deck.id}/share`, { link: 'create' })).json.shareUrl as string;
    const path = new URL(s).pathname;
    const deck = await anon.get(path);
    expect(deck.status).toBe(200);
    expect(deck.body).not.toContain(P2.id);
    expect((await anon.get(`${m(P2.id, 'notes')}/notes`)).status).toBe(401);
  });

  it('T-15: aus dem Projekt entfernte Mitarbeiterin verliert sofort den Zugriff', async () => {
    const { A, B, P2 } = await world();
    const bid = (t.core.db.prepare("SELECT id FROM users WHERE email = 'b@vogele.io'").get() as { id: string }).id;
    const aid = (t.core.db.prepare("SELECT id FROM users WHERE email = 'a@vogele.io'").get() as { id: string }).id;
    await B.put(`/api/projects/${P2.id}/members`, { userIds: [bid, aid] });
    expect((await A.get(`${m(P2.id, 'notes')}/notes`)).status).toBe(200);
    await B.put(`/api/projects/${P2.id}/members`, { userIds: [bid] });
    expect([403, 404]).toContain((await A.get(`${m(P2.id, 'notes')}/notes`)).status);
    expect((await A.get(`/api/projects/${P2.id}`)).status).toBe(404);
  });

  it('T-17/L-10: Kennungen sind zufällig, Link-Tokens nur als Hash gespeichert', async () => {
    const { A, P1, p2 } = await world();
    const ids = [P1.id, p2.note.id, p2.form.id, p2.item.id, p2.deck.id, p2.image.id];
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]{12,}$/);
    expect(new Set(ids).size).toBe(ids.length);
    const g = await A.post(`/api/projects/${P1.id}/guests`, { label: 'Hash-Test', permissions: {} });
    const token = g.json.link.split('/g/')[1];
    const dump = JSON.stringify(t.core.db.prepare('SELECT * FROM guests').all());
    expect(dump).not.toContain(token);
    const sessions = JSON.stringify(t.core.db.prepare('SELECT * FROM sessions').all());
    expect(sessions).not.toContain(A.cookie.split('=')[1]);
  });

  it('L-08: Mitarbeiter legt keinen Kundenzugang für ein fremdes Projekt an', async () => {
    const { A, P2 } = await world();
    const r = await A.post(`/api/projects/${P2.id}/guests`, { label: 'Hintertür', permissions: { notes: 'edit' } });
    expect(r.status).toBe(404);
    expect(t.core.db.prepare("SELECT COUNT(*) AS n FROM guests WHERE label = 'Hintertür'").get()).toEqual({ n: 0 });
  });

  it('L-09: geänderte Stufen gelten beim nächsten Aufruf', async () => {
    const { A, P1 } = await world();
    const k = await t.guest(A, P1.id, { notes: 'edit' });
    expect((await k.c.post(`${m(P1.id, 'notes')}/notes`, { title: 'darf' })).status).toBe(200);
    await A.patch(`/api/projects/${P1.id}/guests/${k.id}`, { permissions: { notes: 'view' } });
    // Sitzung wurde bei Rechteänderung beendet; neu eintreten mit demselben Link
    const again = await t.app.inject({ method: 'POST', url: `/api/guest/${k.token}`, headers: { 'x-vw': '1' }, payload: {} });
    const c = t.client(again.headers['set-cookie'] ? String(again.headers['set-cookie']).split(';')[0] : '');
    expect((await k.c.post(`${m(P1.id, 'notes')}/notes`, { title: 'alt' })).status).toBe(401);
    expect((await c.post(`${m(P1.id, 'notes')}/notes`, { title: 'neu' })).status).toBe(403);
    expect((await c.get(`${m(P1.id, 'notes')}/notes`)).status).toBe(200);
  });

  it('L-12: es gibt keine Selbstregistrierung', async () => {
    await world();
    const anon = t.client();
    for (const u of ['/api/register', '/api/signup', '/api/users', '/api/admin/users']) {
      expect([401, 403, 404], u).toContain((await anon.post(u, { email: 'neu@x.de', password: 'x'.repeat(14), name: 'Neu' })).status);
    }
    expect(t.core.db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'neu@x.de'").get()).toEqual({ n: 0 });
  });

  it('L-11: mehrere Links je Kunde, das Protokoll zeigt den jeweiligen Namen', async () => {
    const { A, P1 } = await world();
    const erika = await t.guest(A, P1.id, { notes: 'edit' }, { label: 'Marketing', name: 'Erika Muster' });
    const max = await t.guest(A, P1.id, { notes: 'edit' }, { label: 'Geschäftsführung', name: 'Max Muster' });
    await erika.c.post(`${m(P1.id, 'notes')}/notes`, { title: 'von Erika' });
    await max.c.post(`${m(P1.id, 'notes')}/notes`, { title: 'von Max' });
    const log = (await A.get(`/api/projects/${P1.id}/audit`)).json.filter((e: any) => e.action === 'note.created');
    expect(log.map((e: any) => e.actorName).sort()).toEqual(
      expect.arrayContaining([expect.stringContaining('Erika'), expect.stringContaining('Max')])
    );
  });

  it('P-06: neues Projekt startet leer, ohne Zugänge, nur mit gewählten Modulen', async () => {
    const { A } = await world();
    const p = await project(A, ['notes'], 'Leer');
    expect((await A.get(`/api/projects/${p.id}`)).json.project.modules).toEqual(['notes']);
    expect((await A.get(`/api/projects/${p.id}/guests`)).json).toEqual([]);
    expect((await A.get(`${m(p.id, 'notes')}/notes`)).json).toEqual([]);
    expect((await A.get(`${m(p.id, 'vspace')}/decks`)).status).toBe(404);
  });
});

describe('Gleichzeitiges Bearbeiten', () => {
  it('G-01/G-02: wer mit altem Stand speichert, bekommt 409 mit Name, der neuere Text bleibt', async () => {
    const { A, K1, P1 } = await world();
    const bid = (t.core.db.prepare("SELECT id FROM users WHERE email = 'b@vogele.io'").get() as { id: string }).id;
    const aid = (t.core.db.prepare("SELECT id FROM users WHERE email = 'a@vogele.io'").get() as { id: string }).id;
    await A.put(`/api/projects/${P1.id}/members`, { userIds: [aid, bid] });
    const B = await t.login('b@vogele.io');
    const n = (await A.post(`${m(P1.id, 'notes')}/notes`, { title: 'Briefing', body: 'v1' })).json;
    const first = await A.put(`${m(P1.id, 'notes')}/notes/${n.id}`, { body: 'von Anna', baseUpdatedAt: n.updatedAt });
    expect(first.status).toBe(200);
    const late = await B.put(`${m(P1.id, 'notes')}/notes/${n.id}`, { body: 'von Ben', baseUpdatedAt: n.updatedAt });
    expect(late.status).toBe(409);
    expect(late.json.code).toBe('stale');
    expect(late.json.error).toContain('Anna');
    expect((await A.get(`${m(P1.id, 'notes')}/notes/${n.id}`)).json.body).toBe('von Anna');
    // Mit aktuellem Stand klappt es
    expect(
      (await B.put(`${m(P1.id, 'notes')}/notes/${first.json.id}`, { body: 'von Ben', baseUpdatedAt: first.json.updatedAt })).status
    ).toBe(200);

    // G-02: Kunde bearbeitet eigene Notiz, VOGELE hat sie inzwischen geändert
    const own = (await K1.post(`${m(P1.id, 'notes')}/notes`, { title: 'Kunde', body: 'k1' })).json;
    await A.put(`${m(P1.id, 'notes')}/notes/${own.id}`, { body: 'korrigiert', baseUpdatedAt: own.updatedAt });
    expect((await K1.put(`${m(P1.id, 'notes')}/notes/${own.id}`, { body: 'k2', baseUpdatedAt: own.updatedAt })).status).toBe(409);
  });

  it('G-01: zwei Speicherungen in derselben Millisekunde werden trotzdem erkannt', async () => {
    const { A, P1 } = await world();
    const n = (await A.post(`${m(P1.id, 'notes')}/notes`, { title: 'x' })).json;
    const [r1, r2] = await Promise.all([
      A.put(`${m(P1.id, 'notes')}/notes/${n.id}`, { body: 'eins', baseUpdatedAt: n.updatedAt }),
      A.put(`${m(P1.id, 'notes')}/notes/${n.id}`, { body: 'zwei', baseUpdatedAt: n.updatedAt })
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
  });

  it('G-03: Fragebogen-Entwurf mit altem Stand speichern gibt 409', async () => {
    const { A, P1 } = await world();
    const f = (await A.post(`${m(P1.id, 'questionnaires')}/forms`, { title: 'Bogen', questions: Q })).json;
    expect(
      (await A.put(`${m(P1.id, 'questionnaires')}/forms/${f.id}`, { title: 'Neu', questions: Q, baseUpdatedAt: f.updatedAt })).status
    ).toBe(200);
    const late = await A.put(`${m(P1.id, 'questionnaires')}/forms/${f.id}`, { title: 'Alt', questions: Q, baseUpdatedAt: f.updatedAt });
    expect(late.status).toBe(409);
    expect(late.json.error).toContain('Anna');
    expect((await A.get(`${m(P1.id, 'questionnaires')}/forms/${f.id}`)).json.title).toBe('Neu');
  });

  it('G-04: V-SPACE mit altem Stand speichern gibt 409', async () => {
    const { A, P1 } = await world();
    const d = (await A.post(`${m(P1.id, 'vspace')}/decks`, { title: 'Deck', clientName: 'Eins' })).json;
    const {
      id,
      images,
      viewUrl,
      createdAt,
      createdByName,
      updatedAt,
      updatedByName,
      visible,
      shareUrl,
      shareExpiresAt,
      exportUrl,
      ...data
    } = d;
    void id;
    void images;
    void viewUrl;
    void createdAt;
    void createdByName;
    void updatedByName;
    void visible;
    void shareUrl;
    void shareExpiresAt;
    void exportUrl;
    expect((await A.put(`${m(P1.id, 'vspace')}/decks/${d.id}`, { ...data, title: 'Neu', baseUpdatedAt: updatedAt })).status).toBe(200);
    const late = await A.put(`${m(P1.id, 'vspace')}/decks/${d.id}`, { ...data, title: 'Alt', baseUpdatedAt: updatedAt });
    expect(late.status).toBe(409);
    expect((await A.get(`${m(P1.id, 'vspace')}/decks/${d.id}`)).json.title).toBe('Neu');
  });

  it('G-08: Speichern einer inzwischen gelöschten Notiz gibt eine verständliche 404', async () => {
    const { A, P1 } = await world();
    const n = (await A.post(`${m(P1.id, 'notes')}/notes`, { title: 'weg' })).json;
    await A.del(`${m(P1.id, 'notes')}/notes/${n.id}`);
    const r = await A.put(`${m(P1.id, 'notes')}/notes/${n.id}`, { body: 'x', baseUpdatedAt: n.updatedAt });
    expect(r.status).toBe(404);
    expect(r.json.error).toMatch(/nicht gefunden/);
  });
});
