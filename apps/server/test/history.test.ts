/**
 * Verlauf (G-15) und Anwesenheit (G-16) über alle Module.
 */
import { afterEach, describe, expect, it } from 'vitest';
import notes from '../../../modules/notes/src/server';
import questionnaires from '../../../modules/questionnaires/src/server';
import vspace from '../../../modules/vspace/src/server';
import { HISTORY_LIMIT } from '@vw/sdk/server';
import { project, testApp } from './helpers';
import { Presence, PRESENCE_TTL_MS } from '../src/core/presence';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());
const m = (pid: string, mod: string) => `/api/p/${pid}/m/${mod}`;
const Q = [{ id: 'a', type: 'text', label: 'Frage A', help: '', required: false, options: [] }];

async function setup() {
  t = await testApp([notes, questionnaires, vspace]);
  t.user('a@vogele.io', 'admin', 'Anna');
  const A = await t.login('a@vogele.io');
  const P = await project(A, ['notes', 'questionnaires', 'vspace']);
  return { A, P };
}

describe('Verlauf', () => {
  it('G-15: Notiz – jede Speicherung ist eine Fassung, Wiederherstellen erzeugt eine neue', async () => {
    const { A, P } = await setup();
    const base = m(P.id, 'notes');
    let n = (await A.post(`${base}/notes`, { title: 'Text', body: '<p>eins</p>' })).json;
    n = (await A.put(`${base}/notes/${n.id}`, { body: '<p>zwei</p>', baseUpdatedAt: n.updatedAt })).json;
    n = (await A.put(`${base}/notes/${n.id}`, { body: '<p>drei</p>', baseUpdatedAt: n.updatedAt })).json;
    const list = (await A.get(`${base}/notes/${n.id}/history`)).json;
    expect(list).toHaveLength(3);
    expect(list[0].byName).toBe('Anna');
    const first = list[2];
    expect((await A.get(`${base}/notes/${n.id}/history/${first.id}`)).json.data.body).toBe('<p>eins</p>');
    const restored = await A.post(`${base}/notes/${n.id}/restore/${first.id}`, { baseUpdatedAt: n.updatedAt });
    expect(restored.json.body).toBe('<p>eins</p>');
    const after = (await A.get(`${base}/notes/${n.id}/history`)).json;
    expect(after).toHaveLength(4);
    expect(after[0].note).toMatch(/Wiederhergestellt/);
    // „drei“ bleibt im Verlauf erhalten
    expect((await A.get(`${base}/notes/${n.id}/history/${after[1].id}`)).json.data.body).toBe('<p>drei</p>');
    // Wiederherstellen mit altem Stand gibt 409
    expect((await A.post(`${base}/notes/${n.id}/restore/${first.id}`, { baseUpdatedAt: n.updatedAt })).status).toBe(409);
  });

  it('Kunden sehen keine internen Fassungen und stellen nur eigene Notizen wieder her', async () => {
    const { A, P } = await setup();
    const base = m(P.id, 'notes');
    let n = (await A.post(`${base}/notes`, { title: 'Geheim', body: 'intern', internal: true })).json;
    n = (await A.put(`${base}/notes/${n.id}`, { body: 'öffentlich', internal: false, baseUpdatedAt: n.updatedAt })).json;
    const k = (await t.guest(A, P.id, { notes: 'edit' })).c;
    const list = (await k.get(`${base}/notes/${n.id}/history`)).json;
    const internal = list.find((r: any) => r.note === 'Angelegt');
    expect((await k.get(`${base}/notes/${n.id}/history/${internal.id}`)).status).toBe(404);
    expect((await k.post(`${base}/notes/${n.id}/restore/${internal.id}`, {})).status).toBe(403);
  });

  it('Verlauf ist auf Projekt und Modul begrenzt', async () => {
    const { A, P } = await setup();
    const P2 = await project(A, ['notes'], 'Zwei');
    const n = (await A.post(`${m(P.id, 'notes')}/notes`, { title: 'x' })).json;
    const rid = (await A.get(`${m(P.id, 'notes')}/notes/${n.id}/history`)).json[0].id;
    const other = (await A.post(`${m(P2.id, 'notes')}/notes`, { title: 'y' })).json;
    expect((await A.get(`${m(P2.id, 'notes')}/notes/${other.id}/history/${rid}`)).status).toBe(404);
    expect((await A.post(`${m(P2.id, 'notes')}/notes/${other.id}/restore/${rid}`, {})).status).toBe(404);
  });

  it(`hält höchstens ${HISTORY_LIMIT} Fassungen und löscht den Verlauf mit dem Datensatz`, async () => {
    const { A, P } = await setup();
    const base = m(P.id, 'notes');
    const n = (await A.post(`${base}/notes`, { title: 'x' })).json;
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) await A.put(`${base}/notes/${n.id}`, { body: String(i) });
    expect((await A.get(`${base}/notes/${n.id}/history`)).json).toHaveLength(HISTORY_LIMIT);
    await A.del(`${base}/notes/${n.id}`);
    expect(t.core.db.prepare('SELECT COUNT(*) AS n FROM revisions').get()).toEqual({ n: 0 });
  });

  it('G-15: Fragebogen und Präsentation lassen sich wiederherstellen', async () => {
    const { A, P } = await setup();
    const fb = m(P.id, 'questionnaires');
    let f = (await A.post(`${fb}/forms`, { title: 'Alt', questions: Q })).json;
    f = (await A.put(`${fb}/forms/${f.id}`, { title: 'Neu', questions: Q, baseUpdatedAt: f.updatedAt })).json;
    const fl = (await A.get(`${fb}/forms/${f.id}/history`)).json;
    expect(fl).toHaveLength(2);
    expect((await A.post(`${fb}/forms/${f.id}/restore/${fl[1].id}`, {})).json.title).toBe('Alt');
    const k = (await t.guest(A, P.id, { questionnaires: 'comment' })).c;
    expect((await k.get(`${fb}/forms/${f.id}/history`)).status).toBe(403);

    const vb = m(P.id, 'vspace');
    const d = (await A.post(`${vb}/decks`, { title: 'Deck alt', clientName: 'K' })).json;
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
    await A.put(`${vb}/decks/${d.id}`, { ...data, title: 'Deck neu', baseUpdatedAt: updatedAt });
    const vl = (await A.get(`${vb}/decks/${d.id}/history`)).json;
    expect(vl).toHaveLength(2);
    expect((await A.post(`${vb}/decks/${d.id}/restore/${vl[1].id}`, {})).json.title).toBe('Deck alt');
  });

  it('Wiederherstellen prüft weiterhin die Regeln (beantwortete Fragen bleiben)', async () => {
    const { A, P } = await setup();
    const fb = m(P.id, 'questionnaires');
    let f = (await A.post(`${fb}/forms`, { title: 'Bogen', questions: [] })).json;
    f = (await A.put(`${fb}/forms/${f.id}`, { title: 'Bogen', questions: Q, baseUpdatedAt: f.updatedAt })).json;
    await A.post(`${fb}/forms/${f.id}/share`, { status: 'open' });
    expect((await A.post(`${fb}/forms/${f.id}/answer`, { answers: { a: 'x' }, consent: true })).status).toBe(200);
    const list = (await A.get(`${fb}/forms/${f.id}/history`)).json;
    const r = await A.post(`${fb}/forms/${f.id}/restore/${list[1].id}`, {});
    expect(r.status).toBe(409);
  });
});

describe('Anwesenheit', () => {
  it('G-16: B sieht, dass A dieselbe Notiz offen hat und bearbeitet', async () => {
    const { A, P } = await setup();
    t.user('b@vogele.io', 'member', 'Ben');
    const bid = (t.core.db.prepare("SELECT id FROM users WHERE email = 'b@vogele.io'").get() as { id: string }).id;
    const aid = (t.core.db.prepare("SELECT id FROM users WHERE email = 'a@vogele.io'").get() as { id: string }).id;
    await A.put(`/api/projects/${P.id}/members`, { userIds: [aid, bid] });
    const B = await t.login('b@vogele.io');
    const url = `/api/projects/${P.id}/presence`;
    expect((await A.post(url, { resource: 'notes:note:abc', editing: true })).json.viewers).toEqual([]);
    const seen = (await B.post(url, { resource: 'notes:note:abc' })).json.viewers;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ name: 'Anna', kind: 'user', editing: true });
    // andere Notiz: niemand da
    expect((await B.post(url, { resource: 'notes:note:xyz' })).json.viewers).toEqual([]);
    // A geht
    await A.post(url, { resource: 'notes:note:abc', leave: true });
    expect((await B.post(url, { resource: 'notes:note:abc' })).json.viewers).toEqual([]);
  });

  it('Kunden erscheinen mit Namen, sehen nur freigegebene Module, fremde Projekte bleiben zu', async () => {
    const { A, P } = await setup();
    const k = (await t.guest(A, P.id, { notes: 'view' })).c;
    const url = `/api/projects/${P.id}/presence`;
    await k.post(url, { resource: 'notes:note:abc' });
    const seen = (await A.post(url, { resource: 'notes:note:abc' })).json.viewers;
    expect(seen[0]).toMatchObject({ name: 'Erika Muster', kind: 'guest' });
    expect((await k.post(url, { resource: 'vspace:deck:abc' })).status).toBe(404);
    expect((await k.post(url, { resource: '../../x' })).status).toBe(400);
    const P2 = await project(A, ['notes'], 'Zwei');
    expect((await k.post(`/api/projects/${P2.id}/presence`, { resource: 'notes:note:abc' })).status).toBe(404);
  });

  it('Einträge verfallen ohne Lebenszeichen', () => {
    const pr = new Presence();
    const a = { kind: 'user', id: 'a', name: 'Anna', email: 'a@x', role: 'member' } as const;
    const b = { kind: 'user', id: 'b', name: 'Ben', email: 'b@x', role: 'member' } as const;
    pr.beat('p', 'notes:note:1', a, false, 0);
    expect(pr.beat('p', 'notes:note:1', b, false, 1000)).toHaveLength(1);
    expect(pr.beat('p', 'notes:note:1', b, false, PRESENCE_TTL_MS + 1)).toHaveLength(0);
  });
});
