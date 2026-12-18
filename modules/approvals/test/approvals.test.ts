import { afterEach, describe, expect, it } from 'vitest';
import approvals, { sniffOk } from '../src/server';
import { project, testApp } from '../../../apps/server/test/helpers';
import { JPG, PDF, PNG } from '../../../apps/server/test/fixtures';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());
const base = (pid: string) => `/api/p/${pid}/m/approvals`;

async function setup() {
  t = await testApp([approvals]);
  t.user('a@vogele.io', 'admin');
  const a = await t.login('a@vogele.io');
  const p = await project(a, ['approvals']);
  const item = (await a.post(`${base(p.id)}/items`, { title: 'Logo-Entwurf' })).json;
  const v1 = await a.upload(`${base(p.id)}/items/${item.id}/versions`, [{ name: 'logo-v1.png', mime: 'image/png', data: PNG }], {
    note: 'Erster Entwurf'
  });
  expect(v1.status).toBe(200);
  const kunde = await t.guest(a, p.id, { approvals: 'comment' });
  return { a, p, item, v1: v1.json, kunde: kunde.c };
}

describe('Dateiprüfung', () => {
  it('erkennt echte Dateitypen', () => {
    expect(sniffOk('image/png', PNG)).toBe(true);
    expect(sniffOk('application/pdf', PDF)).toBe(true);
    expect(sniffOk('image/jpeg', JPG)).toBe(true);
    expect(sniffOk('image/png', Buffer.from('<html>'))).toBe(false);
  });
});

describe('Freigaben', () => {
  it('versioniert Entwürfe und lehnt falsche Dateien ab', async () => {
    const { a, p, item, v1 } = await setup();
    expect(v1).toMatchObject({ number: 1, fileName: 'logo-v1.png', note: 'Erster Entwurf' });
    expect(v1.sha256).toHaveLength(64);
    const fake = await a.upload(`${base(p.id)}/items/${item.id}/versions`, [
      { name: 'x.png', mime: 'image/png', data: Buffer.from('<script>') }
    ]);
    expect(fake.status).toBe(400);
    const html = await a.upload(`${base(p.id)}/items/${item.id}/versions`, [
      { name: 'x.html', mime: 'text/html', data: Buffer.from('<p>') }
    ]);
    expect(html.status).toBe(415);
    const v2 = await a.upload(`${base(p.id)}/items/${item.id}/versions`, [{ name: 'logo-v2.pdf', mime: 'application/pdf', data: PDF }]);
    expect(v2.json.number).toBe(2);
    const full = (await a.get(`${base(p.id)}/items/${item.id}`)).json;
    expect(full.versions.map((v: any) => v.number)).toEqual([2, 1]);
    expect(full.currentVersion.number).toBe(2);
    const file = await a.get(`${base(p.id)}/versions/${v1.id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
  });

  it('Kunde markiert im Bild, VOGELE erledigt Markierungen', async () => {
    const { a, p, v1, kunde } = await setup();
    const m = await kunde.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.2, y: 0.3, text: 'Schrift größer' });
    expect(m.status).toBe(200);
    expect(m.json).toMatchObject({ page: 1, authorName: 'Erika Muster', mine: true, resolved: false });
    expect((await kunde.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.9, y: 0.9, w: 0.5, h: 0.1, text: 'raus' })).status).toBe(400);
    const vogele = await a.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.5, y: 0.5, text: 'Hinweis von uns' });
    // Kunde darf fremde Markierung weder ändern noch löschen
    expect((await kunde.patch(`${base(p.id)}/marks/${vogele.json.id}`, { text: 'x' })).status).toBe(403);
    expect((await kunde.del(`${base(p.id)}/marks/${vogele.json.id}`)).status).toBe(403);
    // VOGELE erledigt die Kunden-Markierung
    const done = await a.patch(`${base(p.id)}/marks/${m.json.id}`, { resolved: true });
    expect(done.json.resolved).toBe(true);
    expect((await a.get(`${base(p.id)}/items`)).json[0].openMarks).toBe(1);
  });

  it('Entscheidung wird unveränderlich protokolliert', async () => {
    const { a, p, item, v1, kunde } = await setup();
    // Änderung ohne Beschreibung und ohne Markierung: abgelehnt
    expect(
      (
        await kunde.post(`${base(p.id)}/items/${item.id}/decide`, {
          versionId: v1.id,
          decision: 'changes',
          name: 'Erika Muster',
          confirm: true
        })
      ).status
    ).toBe(400);
    // ohne Bestätigung: abgelehnt
    expect(
      (await kunde.post(`${base(p.id)}/items/${item.id}/decide`, { versionId: v1.id, decision: 'approved', name: 'Erika Muster' })).status
    ).toBe(400);
    const ch = await kunde.post(`${base(p.id)}/items/${item.id}/decide`, {
      versionId: v1.id,
      decision: 'changes',
      comment: 'Farbe dunkler',
      name: 'Erika Muster',
      confirm: true
    });
    expect(ch.status).toBe(200);
    expect(ch.json.ip).toBeUndefined(); // Kunden sehen keine IP
    expect((await a.get(`${base(p.id)}/items/${item.id}`)).json.status).toBe('changes');

    // neue Version: Status wieder offen, alte Version kann nicht mehr freigegeben werden
    const v2 = (await a.upload(`${base(p.id)}/items/${item.id}/versions`, [{ name: 'v2.png', mime: 'image/png', data: PNG }])).json;
    expect((await a.get(`${base(p.id)}/items/${item.id}`)).json.status).toBe('open');
    expect(
      (
        await kunde.post(`${base(p.id)}/items/${item.id}/decide`, {
          versionId: v1.id,
          decision: 'approved',
          name: 'Erika Muster',
          confirm: true
        })
      ).status
    ).toBe(409);
    const ok = await kunde.post(`${base(p.id)}/items/${item.id}/decide`, {
      versionId: v2.id,
      decision: 'approved',
      name: 'Erika Muster',
      confirm: true
    });
    expect(ok.json).toMatchObject({ decision: 'approved', versionNumber: 2, name: 'Erika Muster' });

    const full = (await a.get(`${base(p.id)}/items/${item.id}`)).json;
    expect(full.status).toBe('approved');
    expect(full.decisions).toHaveLength(2);
    expect(full.decisions[0].ip).toBeTruthy();
    expect(full.decisions[0].sha256).toBe(v2.sha256);

    const txt = await a.get(`${base(p.id)}/items/${item.id}/protocol.txt`);
    expect(txt.body).toContain('FREIGEGEBEN  Version 2');
    expect(txt.body).toContain('ÄNDERUNG GEWÜNSCHT  Version 1');
    expect((await kunde.get(`${base(p.id)}/items/${item.id}/protocol.txt`)).status).toBe(403);

    // Datenbank verweigert Änderungen am Protokoll
    expect(() => t.core.db.prepare(`UPDATE m_approvals_decisions SET name = 'x'`).run()).toThrow(/unveränderlich/);
    // Element mit Entscheidungen kann nicht gelöscht, nur archiviert werden
    expect((await a.del(`${base(p.id)}/items/${item.id}`)).status).toBe(409);
    expect((await a.patch(`${base(p.id)}/items/${item.id}`, { archived: true })).json.archived).toBe(true);
    expect((await a.get(`${base(p.id)}/items`)).json).toHaveLength(0);
    expect((await a.get(`${base(p.id)}/items?archived=1`)).json).toHaveLength(1);
  });

  it('Versand an den Kunden wird vermerkt, nur VOGELE sieht ihn; Beschreibung wird bereinigt', async () => {
    const { a, p, item, kunde } = await setup();
    const r = await a.post(`${base(p.id)}/items/${item.id}/sent`, { toName: 'Erika Muster' });
    expect(r.status).toBe(200);
    const full = (await a.get(`${base(p.id)}/items/${item.id}`)).json;
    expect(full.sends).toEqual([expect.objectContaining({ toName: 'Erika Muster', byName: 'a', versionNumber: 1 })]);
    expect((await kunde.get(`${base(p.id)}/items/${item.id}`)).json.sends).toEqual([]);
    expect((await kunde.post(`${base(p.id)}/items/${item.id}/sent`, { toName: 'x' })).status).toBe(403);
    const u = await a.patch(`${base(p.id)}/items/${item.id}`, { description: '<p>Bitte <b>Farbe</b> prüfen</p><script>x</script>' });
    expect(u.json.description).toBe('<p>Bitte <b>Farbe</b> prüfen</p>');
  });

  it('Rechte: nur ansehen heißt nicht markieren oder entscheiden', async () => {
    const { a, p, item, v1 } = await setup();
    const viewer = (await t.guest(a, p.id, { approvals: 'view' })).c;
    expect((await viewer.get(`${base(p.id)}/items/${item.id}`)).status).toBe(200);
    expect((await viewer.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.1, y: 0.1, text: 'x' })).status).toBe(403);
    expect(
      (await viewer.post(`${base(p.id)}/items/${item.id}/decide`, { versionId: v1.id, decision: 'approved', name: 'X Y', confirm: true }))
        .status
    ).toBe(403);
    expect((await viewer.post(`${base(p.id)}/items`, { title: 'x' })).status).toBe(403);
    // Datei über Kern-Route abrufbar, weil Zugang das Modul sehen darf
    expect((await viewer.get(v1.url)).status).toBe(200);
    // anderer Kunde ohne Freigabe-Recht: nicht
    const other = (await t.guest(a, p.id, {})).c;
    expect((await other.get(v1.url)).status).toBe(404);
  });

  it('löscht Element ohne Entscheidungen samt Dateien', async () => {
    const { a, p, item, v1 } = await setup();
    expect((await a.del(`${base(p.id)}/items/${item.id}`)).status).toBe(200);
    expect((await a.get(v1.url)).status).toBe(404);
  });

  it('A-07: Änderungswunsch braucht Kommentar oder offene Markierung', async () => {
    const { p, item, v1, kunde } = await setup();
    const r = await kunde.post(`${base(p.id)}/items/${item.id}/decide`, {
      versionId: v1.id,
      decision: 'changes',
      name: 'Erika Muster',
      confirm: true
    });
    expect(r.status).toBe(400);
    await kunde.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.5, y: 0.5, text: 'Logo größer' });
    expect(
      (
        await kunde.post(`${base(p.id)}/items/${item.id}/decide`, {
          versionId: v1.id,
          decision: 'changes',
          name: 'Erika Muster',
          confirm: true
        })
      ).status
    ).toBe(200);
  });

  it('A-09: archiviertes Element nimmt keine Version, Markierung oder Entscheidung an', async () => {
    const { a, p, item, v1, kunde } = await setup();
    await a.patch(`${base(p.id)}/items/${item.id}`, { archived: true });
    expect((await a.upload(`${base(p.id)}/items/${item.id}/versions`, [{ name: 'v2.png', mime: 'image/png', data: PNG }])).status).toBe(
      409
    );
    expect((await kunde.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.1, y: 0.1, text: 'x' })).status).toBe(409);
    expect(
      (
        await kunde.post(`${base(p.id)}/items/${item.id}/decide`, {
          versionId: v1.id,
          decision: 'approved',
          name: 'Erika Muster',
          confirm: true
        })
      ).status
    ).toBe(409);
  });

  it('A-10/G-09: Markierungen gehören zur Version; Entscheidung über alte Version gibt 409', async () => {
    const { a, p, item, v1, kunde } = await setup();
    await kunde.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.1, y: 0.1, text: 'zu v1' });
    const v2 = (await a.upload(`${base(p.id)}/items/${item.id}/versions`, [{ name: 'v2.png', mime: 'image/png', data: PNG }])).json;
    await kunde.post(`${base(p.id)}/versions/${v2.id}/marks`, { x: 0.2, y: 0.2, text: 'zu v2' });
    const marks = (await kunde.get(`${base(p.id)}/items/${item.id}`)).json.marks as { versionId: string; text: string }[];
    expect(marks.filter((m) => m.versionId === v1.id).map((m) => m.text)).toEqual(['zu v1']);
    expect(marks.filter((m) => m.versionId === v2.id).map((m) => m.text)).toEqual(['zu v2']);
    const old = await kunde.post(`${base(p.id)}/items/${item.id}/decide`, {
      versionId: v1.id,
      decision: 'approved',
      name: 'Erika Muster',
      confirm: true
    });
    expect(old.status).toBe(409);
    expect(old.json.error).toContain('Version 2');
  });

  it('G-10/G-11/G-12: gleichzeitige Uploads, Markierungen und Entscheidungen gehen nicht verloren', async () => {
    const { a, p, item, v1, kunde } = await setup();
    const zweiter = (await t.guest(a, p.id, { approvals: 'comment' })).c;
    await Promise.all([
      kunde.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.1, y: 0.1, text: 'eins' }),
      zweiter.post(`${base(p.id)}/versions/${v1.id}/marks`, { x: 0.3, y: 0.3, text: 'zwei' })
    ]);
    expect((await a.get(`${base(p.id)}/items/${item.id}`)).json.marks).toHaveLength(2);

    const decisions = await Promise.all([
      kunde.post(`${base(p.id)}/items/${item.id}/decide`, { versionId: v1.id, decision: 'approved', name: 'Erika Muster', confirm: true }),
      zweiter.post(`${base(p.id)}/items/${item.id}/decide`, {
        versionId: v1.id,
        decision: 'changes',
        comment: 'Farbe',
        name: 'Max Muster',
        confirm: true
      })
    ]);
    expect(decisions.map((d) => d.status)).toEqual([200, 200]);
    const detail = (await a.get(`${base(p.id)}/items/${item.id}`)).json;
    expect(detail.decisions).toHaveLength(2);
    // Status folgt der späteren Entscheidung
    expect(detail.status).toBe(detail.decisions[0].decision);

    const ups = await Promise.all(
      [1, 2, 3].map((i) => a.upload(`${base(p.id)}/items/${item.id}/versions`, [{ name: `v${i}.png`, mime: 'image/png', data: PNG }]))
    );
    expect(ups.map((u) => u.status)).toEqual([200, 200, 200]);
    expect(ups.map((u) => u.json.number).sort()).toEqual([2, 3, 4]);
  });
});
