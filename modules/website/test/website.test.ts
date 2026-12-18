import { afterEach, describe, expect, it } from 'vitest';
import website from '../src/server';
import notes from '../../notes/src/server';
import { cleanHtml, hasOpenQuestion, toMarkdown } from '../src/html';
import { project, testApp } from '../../../apps/server/test/helpers';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());

const base = (pid: string) => `/api/p/${pid}/m/website`;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const PDF = Buffer.from('%PDF-1.4\n%%EOF');
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(20)]);

async function setup() {
  t = await testApp([website, notes]);
  t.user('a@vogele.io', 'admin');
  const a = await t.login('a@vogele.io');
  const p = await project(a, ['website']);
  const site = (await a.get(`${base(p.id)}/site`)).json;
  const ops = async (c: typeof a, list: unknown[]) => c.post(`${base(p.id)}/ops`, { ops: list });
  return { a, p, home: site.pages[0], ops };
}

describe('Website: Sitemap', () => {
  it('startet leer mit einer Startseite', async () => {
    const { home, a, p } = await setup();
    expect(home).toMatchObject({ title: 'Startseite', home: true, section: 'main' });
    const s = (await a.get(`${base(p.id)}/site`)).json;
    expect(s.pages).toHaveLength(1);
    expect(s.blocks).toHaveLength(0);
  });

  it('Seiten und Blöcke anlegen, Reihenfolge, Unterseiten, Bereich Legal', async () => {
    const { a, home, ops } = await setup();
    const r1 = await ops(a, [
      { op: 'page.add', parentId: home.id, title: 'Leistungen' },
      { op: 'page.add', parentId: null, title: 'Kontakt' }
    ]);
    expect(r1.status).toBe(200);
    const [leist, kontakt] = r1.json.created;
    const r2 = await ops(a, [
      { op: 'page.add', parentId: null, title: 'Über uns', index: 0 },
      { op: 'page.add', parentId: leist, title: 'Beratung' },
      { op: 'page.add', parentId: null, section: 'footer', title: 'Impressum' },
      { op: 'block.add', pageId: leist, label: 'Hero', color: '#004c94' }
    ]);
    const tops = r2.json.pages
      .filter((x: any) => !x.parentId && x.section === 'main' && !x.home)
      .sort((x: any, y: any) => x.position - y.position)
      .map((x: any) => x.title);
    expect(tops).toEqual(['Über uns', 'Leistungen', 'Kontakt']);
    expect(r2.json.pages.find((x: any) => x.title === 'Beratung').parentId).toBe(leist);
    expect(r2.json.pages.find((x: any) => x.title === 'Impressum').section).toBe('footer');
    expect(r2.json.blocks[0]).toMatchObject({ label: 'Hero', color: '#004c94', pageId: leist, empty: true });
    expect(kontakt).toBeTruthy();
    // Farben nur aus der Palette
    expect((await ops(a, [{ op: 'page.update', id: leist, color: '#ff0000' }])).status).toBe(400);
  });

  it('S-04: Seite unter sich selbst oder ein eigenes Kind verschieben wird abgelehnt', async () => {
    const { a, home, ops } = await setup();
    const [x] = (await ops(a, [{ op: 'page.add', parentId: home.id, title: 'X' }])).json.created;
    const [kid] = (await ops(a, [{ op: 'page.add', parentId: x, title: 'Kind' }])).json.created;
    const [enkel] = (await ops(a, [{ op: 'page.add', parentId: kid, title: 'Enkel' }])).json.created;
    for (const target of [x, kid, enkel]) {
      const r = await ops(a, [{ op: 'page.move', id: x, parentId: target, section: 'main' }]);
      expect(r.status).toBe(400);
    }
    // Startseite bleibt oben
    expect((await ops(a, [{ op: 'page.move', id: home.id, parentId: x, section: 'main' }])).status).toBe(400);
    expect((await ops(a, [{ op: 'page.delete', id: home.id }])).status).toBe(400);
    // In einen anderen Bereich: Unterseiten wandern mit
    const moved = await ops(a, [{ op: 'page.move', id: x, parentId: null, section: 'footer' }]);
    expect(
      moved.json.pages
        .filter((p: any) => p.section === 'footer')
        .map((p: any) => p.title)
        .sort()
    ).toEqual(['Enkel', 'Kind', 'X']);
  });

  it('Ungültige Operationen ändern nichts (alles oder nichts)', async () => {
    const { a, home, ops, p } = await setup();
    const r = await ops(a, [
      { op: 'page.add', parentId: home.id, title: 'Gut' },
      { op: 'page.delete', id: 'gibtsnicht' }
    ]);
    expect(r.status).toBe(404);
    expect((await a.get(`${base(p.id)}/site`)).json.pages).toHaveLength(1);
  });

  it('S-01: Kunde legt Seite an, verschiebt oder löscht sie → 403', async () => {
    const { a, home, ops, p } = await setup();
    const [x] = (await ops(a, [{ op: 'page.add', parentId: home.id, title: 'X' }])).json.created;
    const g = (await t.guest(a, p.id, { website: 'edit' })).c;
    for (const o of [
      { op: 'page.add', parentId: null, title: 'Neu' },
      { op: 'page.move', id: x, parentId: null, section: 'footer' },
      { op: 'page.delete', id: x },
      { op: 'page.update', id: x, title: 'Umbenannt' },
      { op: 'bg', type: 'light' }
    ]) {
      expect((await ops(g, [o])).status).toBe(403);
    }
    expect((await g.get(`${base(p.id)}/trash`)).status).toBe(403);
    // Ansehen geht
    expect((await g.get(`${base(p.id)}/site`)).status).toBe(200);
  });

  it('S-02 / X-01: Kunde mit edit ergänzt Text, Struktur bleibt, Verlauf zeigt Name und Zeit', async () => {
    const { a, home, ops, p } = await setup();
    const [bid] = (await ops(a, [{ op: 'block.add', pageId: home.id, label: 'Hero' }])).json.created;
    const before = (await a.get(`${base(p.id)}/site`)).json;
    const g = (await t.guest(a, p.id, { website: 'edit' })).c;
    const r = await g.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>Willkommen</p>', baseUpdatedAt: before.blocks[0].textUpdatedAt });
    expect(r.status).toBe(200);
    expect(r.json.textUpdatedByName).toBe('Erika Muster');
    const after = (await a.get(`${base(p.id)}/site`)).json;
    expect(after.pages).toEqual(before.pages);
    expect(after.blocks[0]).toMatchObject({ label: 'Hero', html: '<p>Willkommen</p>', empty: false });
    const h = await a.get(`${base(p.id)}/blocks/${bid}/history`);
    expect(h.json[0]).toMatchObject({ byName: 'Erika Muster' });
    expect(h.json[0].createdAt).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it('X-02: Kunde mit view ändert einen Text → 403', async () => {
    const { a, home, ops, p } = await setup();
    const [bid] = (await ops(a, [{ op: 'block.add', pageId: home.id }])).json.created;
    const g = (await t.guest(a, p.id, { website: 'view' })).c;
    expect((await g.get(`${base(p.id)}/site`)).status).toBe(200);
    expect((await g.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>x</p>' })).status).toBe(403);
    expect((await g.upload(`${base(p.id)}/blocks/${bid}/files`, [{ name: 'a.png', mime: 'image/png', data: PNG }])).status).toBe(403);
  });

  it('X-03: HTML und Skripte im Text werden bereinigt', async () => {
    const { a, home, ops, p } = await setup();
    const [bid] = (await ops(a, [{ op: 'block.add', pageId: home.id }])).json.created;
    const r = await a.put(`${base(p.id)}/blocks/${bid}/text`, {
      html: '<h2 onclick="x()">Titel</h2><script>alert(1)</script><p style="color:red">Text <a href="javascript:alert(1)">Link</a> <img src=x onerror=alert(1)></p><iframe src="//böse"></iframe>'
    });
    expect(r.json.html).toBe('<h2>Titel</h2><p>Text Link </p>');
  });

  it('G-05: Text mit altem Stand speichern → 409, keine Fassung geht verloren', async () => {
    const { a, home, ops, p } = await setup();
    const [bid] = (await ops(a, [{ op: 'block.add', pageId: home.id }])).json.created;
    const stand = (await a.get(`${base(p.id)}/blocks/${bid}`)).json.textUpdatedAt;
    const g = (await t.guest(a, p.id, { website: 'edit' })).c;
    expect((await g.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>Kunde</p>', baseUpdatedAt: stand })).status).toBe(200);
    const late = await a.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>VOGELE</p>', baseUpdatedAt: stand });
    expect(late.status).toBe(409);
    expect(late.json.code).toBe('stale');
    expect(late.json.error).toContain('Erika Muster');
    expect((await a.get(`${base(p.id)}/blocks/${bid}`)).json.html).toBe('<p>Kunde</p>');
  });

  it('G-06: Änderungen an verschiedenen Blöcken derselben Seite bleiben beide erhalten', async () => {
    const { a, home, ops, p } = await setup();
    const [b1, b2] = (
      await ops(a, [
        { op: 'block.add', pageId: home.id, label: 'Eins' },
        { op: 'block.add', pageId: home.id, label: 'Zwei' }
      ])
    ).json.created;
    const s = (await a.get(`${base(p.id)}/site`)).json;
    const g = (await t.guest(a, p.id, { website: 'edit' })).c;
    const st = (id: string) => s.blocks.find((b: any) => b.id === id).textUpdatedAt;
    expect((await g.put(`${base(p.id)}/blocks/${b1}/text`, { html: '<p>Kunde</p>', baseUpdatedAt: st(b1) })).status).toBe(200);
    expect((await a.put(`${base(p.id)}/blocks/${b2}/text`, { html: '<p>VOGELE</p>', baseUpdatedAt: st(b2) })).status).toBe(200);
    const after = (await a.get(`${base(p.id)}/site`)).json.blocks.map((b: any) => b.html);
    expect(after).toEqual(['<p>Kunde</p>', '<p>VOGELE</p>']);
  });

  it('G-07: Seite verschieben oder Block umbenennen, während der Kunde schreibt: Text landet an der Seite am neuen Ort', async () => {
    const { a, home, ops, p } = await setup();
    const [x, y] = (
      await ops(a, [
        { op: 'page.add', parentId: home.id, title: 'X' },
        { op: 'page.add', parentId: home.id, title: 'Y' }
      ])
    ).json.created;
    const [bid] = (await ops(a, [{ op: 'block.add', pageId: x, label: 'Text' }])).json.created;
    const stand = (await a.get(`${base(p.id)}/blocks/${bid}`)).json.textUpdatedAt;
    // VOGELE räumt um, während der Kunde tippt
    await ops(a, [
      { op: 'page.move', id: x, parentId: y, section: 'main' },
      { op: 'block.update', id: bid, label: 'Einleitung', color: '#028183' }
    ]);
    const g = (await t.guest(a, p.id, { website: 'edit' })).c;
    expect((await g.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>Neu</p>', baseUpdatedAt: stand })).status).toBe(200);
    const s = (await a.get(`${base(p.id)}/site`)).json;
    expect(s.pages.find((q: any) => q.id === x).parentId).toBe(y);
    expect(s.blocks[0]).toMatchObject({ pageId: x, label: 'Einleitung', html: '<p>Neu</p>' });
    // Block auf andere Seite verschieben: Text kommt mit
    await ops(a, [{ op: 'block.move', id: bid, pageId: y, index: 0 }]);
    expect((await a.get(`${base(p.id)}/site`)).json.blocks[0]).toMatchObject({ pageId: y, html: '<p>Neu</p>' });
  });

  it('S-03: Seite mit Kundentext löschen: Papierkorb, wiederherstellen, Text und Verlauf sind wieder da', async () => {
    const { a, home, ops, p } = await setup();
    const [x] = (await ops(a, [{ op: 'page.add', parentId: home.id, title: 'X' }])).json.created;
    const [kid] = (await ops(a, [{ op: 'page.add', parentId: x, title: 'Kind' }])).json.created;
    const [bid] = (await ops(a, [{ op: 'block.add', pageId: kid, label: 'Text' }])).json.created;
    const g = (await t.guest(a, p.id, { website: 'edit' })).c;
    await g.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>Kundentext</p>' });
    await g.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>Kundentext 2</p>' });

    const del = await ops(a, [{ op: 'page.delete', id: x }]);
    expect(del.json.pages.map((q: any) => q.title)).toEqual(['Startseite']);
    expect(del.json.blocks).toHaveLength(0);
    // Kunde kommt nicht mehr an den Block
    expect((await g.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>x</p>' })).status).toBe(404);
    // VOGELE sieht Papierkorb und Verlauf weiterhin
    const trash = (await a.get(`${base(p.id)}/trash`)).json;
    expect(trash.pages).toEqual([expect.objectContaining({ id: x, title: 'X', blocks: 1, texts: 1 })]);
    expect((await a.get(`${base(p.id)}/blocks/${bid}/history`)).json).toHaveLength(2);

    const back = await ops(a, [{ op: 'page.restore', id: x }]);
    expect(back.json.pages.map((q: any) => q.title).sort()).toEqual(['Kind', 'Startseite', 'X']);
    expect(back.json.blocks[0]).toMatchObject({ id: bid, html: '<p>Kundentext 2</p>' });
    expect(back.json.pages.find((q: any) => q.id === kid).parentId).toBe(x);
    // Ältere Fassung zurückholen
    const hist = (await a.get(`${base(p.id)}/blocks/${bid}/history`)).json;
    const r = await a.post(`${base(p.id)}/blocks/${bid}/restore/${hist[1].id}`, {});
    expect(r.json.html).toBe('<p>Kundentext</p>');
  });

  it('Einzelnen Block löschen und wiederherstellen', async () => {
    const { a, home, ops, p } = await setup();
    const [b1, b2] = (
      await ops(a, [
        { op: 'block.add', pageId: home.id, label: 'A' },
        { op: 'block.add', pageId: home.id, label: 'B' }
      ])
    ).json.created;
    await ops(a, [{ op: 'block.delete', id: b1 }]);
    expect((await a.get(`${base(p.id)}/trash`)).json.blocks.map((b: any) => b.label)).toEqual(['A']);
    const back = await ops(a, [{ op: 'block.restore', id: b1 }]);
    expect(back.json.blocks.map((b: any) => b.id)).toEqual([b2, b1]);
  });

  it('X-04: Anhänge am Block: Bild, PDF, DOCX; falscher Typ, falscher Inhalt und über 25 MB abgelehnt', async () => {
    const { a, home, ops, p } = await setup();
    const [bid] = (await ops(a, [{ op: 'block.add', pageId: home.id }])).json.created;
    const g = (await t.guest(a, p.id, { website: 'edit' })).c;
    const up = (c: typeof a, f: { name: string; mime: string; data: Buffer }) => c.upload(`${base(p.id)}/blocks/${bid}/files`, [f]);
    expect((await up(g, { name: 'a.png', mime: 'image/png', data: PNG })).status).toBe(200);
    expect((await up(g, { name: 'b.pdf', mime: 'application/pdf', data: PDF })).status).toBe(200);
    const ok = await up(a, { name: 'c.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
    expect(ok.status).toBe(200);
    expect(ok.json.files.map((f: any) => f.name)).toEqual(['a.png', 'b.pdf', 'c.docx']);
    expect((await up(g, { name: 'x.html', mime: 'text/html', data: Buffer.from('<script>') })).status).toBe(415);
    expect((await up(g, { name: 'fake.png', mime: 'image/png', data: Buffer.from('<html>') })).status).toBe(400);
    const big = Buffer.concat([PDF, Buffer.alloc(25 * 1024 * 1024)]);
    expect((await up(g, { name: 'gross.pdf', mime: 'application/pdf', data: big })).status).toBe(413);
    // Datei abrufen, Kunde löscht nur eigene
    const files = ok.json.files;
    const got = await g.get(`${base(p.id)}/files/${files[0].id}`);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toContain('image/png');
    expect((await g.del(`${base(p.id)}/files/${files[2].id}`)).status).toBe(403);
    expect((await g.del(`${base(p.id)}/files/${files[0].id}`)).status).toBe(200);
  });

  it('X-05: Export Markdown, Word und Druckansicht enthalten nur Texte dieses Projekts', async () => {
    const { a, home, ops, p } = await setup();
    const [bid] = (
      await ops(a, [
        { op: 'block.add', pageId: home.id, label: 'Hero' },
        { op: 'page.add', parentId: null, section: 'footer', title: 'Impressum' }
      ])
    ).json.created;
    await a.put(`${base(p.id)}/blocks/${bid}/text`, {
      html: '<h6>Kicker</h6><h2>Hallo Welt</h2><p>Text mit <strong>fett</strong></p><ul><li>eins</li></ul>'
    });
    const other = await project(a, ['website'], 'Anderes');
    const o = (await a.get(`${base(other.id)}/site`)).json;
    const [ob] = (await a.post(`${base(other.id)}/ops`, { ops: [{ op: 'block.add', pageId: o.pages[0].id }] })).json.created;
    await a.put(`${base(other.id)}/blocks/${ob}/text`, { html: '<p>GEHEIM-ANDERES-PROJEKT</p>' });

    const md = await a.get(`${base(p.id)}/export?format=md`);
    expect(md.headers['content-type']).toContain('text/markdown');
    expect(md.body).toContain('# Startseite');
    expect(md.body).toContain('## Hallo Welt');
    expect(md.body).toContain('**fett**');
    expect(md.body).toContain('- eins');
    expect(md.body).toContain('# Impressum (Legal)');
    const doc = await a.get(`${base(p.id)}/export?format=doc`);
    expect(doc.headers['content-disposition']).toContain('.doc');
    expect(doc.body).toContain('<h2>Hallo Welt</h2>');
    const html = await a.get(`${base(p.id)}/export?format=html`);
    expect(html.headers['content-type']).toContain('text/html');
    for (const r of [md, doc, html]) expect(r.body).not.toContain('GEHEIM');
    // Kunde mit Leserecht darf exportieren
    const g = (await t.guest(a, p.id, { website: 'view' })).c;
    expect((await g.get(`${base(p.id)}/export?format=md`)).status).toBe(200);
  });

  it('X-06: Neues Projekt aus Blaupause übernimmt nur die Struktur', async () => {
    const { a, home, ops, p } = await setup();
    const [x] = (
      await ops(a, [
        { op: 'page.add', parentId: home.id, title: 'Leistungen' },
        { op: 'page.update', id: home.id, color: '#2d3f54' }
      ])
    ).json.created;
    const [bid] = (
      await ops(a, [
        { op: 'block.add', pageId: x, label: 'Hero', color: '#1dbd8e' },
        { op: 'page.add', parentId: x, title: 'Unter' },
        { op: 'bg', type: 'light', cards: 'dark' }
      ])
    ).json.created;
    await a.put(`${base(p.id)}/blocks/${bid}/text`, { html: '<p>Kundentext</p>' });
    await a.upload(`${base(p.id)}/blocks/${bid}/files`, [{ name: 'a.png', mime: 'image/png', data: PNG }]);

    const neu = await project(a, ['website'], 'Neu');
    const r = await a.post(`${base(neu.id)}/copy-structure`, { fromProjectId: p.id });
    expect(r.status).toBe(200);
    expect(r.json.pages.map((q: any) => q.title).sort()).toEqual(['Leistungen', 'Startseite', 'Unter']);
    expect(r.json.pages.find((q: any) => q.home).color).toBe('#2d3f54');
    expect(r.json.blocks).toEqual([expect.objectContaining({ label: 'Hero', color: '#1dbd8e', html: '', files: [] })]);
    expect(r.json.bg).toMatchObject({ type: 'light', cards: 'dark' });
    expect(r.json.pages.find((q: any) => q.title === 'Unter').parentId).toBe(r.json.pages.find((q: any) => q.title === 'Leistungen').id);
    // Nur in ein leeres Projekt
    expect((await a.post(`${base(neu.id)}/copy-structure`, { fromProjectId: p.id })).status).toBe(409);
  });

  it('X-06: Blaupause aus einem fremden Projekt geht nicht', async () => {
    const { a, p } = await setup();
    t.user('b@vogele.io');
    const b = await t.login('b@vogele.io');
    const fremd = await project(b, ['website'], 'Fremd');
    const r = await a.post(`${base(p.id)}/copy-structure`, { fromProjectId: fremd.id });
    // Admin hat überall Zugriff; Mitarbeiter ohne Zugriff nicht
    expect(r.status).toBe(200);
    const mine = await project(b, ['website'], 'Meins');
    expect((await b.get(`${base(mine.id)}/blueprints`)).json.map((x: any) => x.name)).toEqual(['Fremd']);
    expect((await a.get(`${base(p.id)}/blueprints`)).json.map((x: any) => x.name).sort()).toEqual(['Fremd', 'Meins']);
    const r2 = await b.post(`${base(mine.id)}/copy-structure`, { fromProjectId: p.id });
    expect(r2.status).toBe(404);
    // Projekt ohne Website-Modul
    const ohne = await project(a, ['notes'], 'Ohne');
    expect((await a.post(`${base(p.id)}/copy-structure`, { fromProjectId: ohne.id })).status).toBe(404);
  });

  it('Trennung: Blöcke, Dateien und Operationen eines anderen Projekts sind nicht erreichbar', async () => {
    const { a, home, ops, p } = await setup();
    const [bid] = (await ops(a, [{ op: 'block.add', pageId: home.id }])).json.created;
    const f = await a.upload(`${base(p.id)}/blocks/${bid}/files`, [{ name: 'a.png', mime: 'image/png', data: PNG }]);
    const other = await project(a, ['website'], 'Anderes');
    expect((await a.put(`${base(other.id)}/blocks/${bid}/text`, { html: '<p>x</p>' })).status).toBe(404);
    expect((await a.get(`${base(other.id)}/files/${f.json.files[0].id}`)).status).toBe(404);
    expect((await a.post(`${base(other.id)}/ops`, { ops: [{ op: 'block.delete', id: bid }] })).status).toBe(404);
    expect((await a.post(`${base(other.id)}/ops`, { ops: [{ op: 'page.add', parentId: home.id }] })).status).toBe(404);
    const g = (await t.guest(a, other.id, { website: 'edit' })).c;
    expect((await g.get(`${base(p.id)}/site`)).status).toBeGreaterThanOrEqual(403);
  });

  it('Hintergrund: Farbe, Bild hochladen und wählen', async () => {
    const { a, ops, p } = await setup();
    expect((await ops(a, [{ op: 'bg', type: 'image' }])).status).toBe(400);
    const up = await a.upload(`${base(p.id)}/backgrounds`, [{ name: 'bg.png', mime: 'image/png', data: PNG }]);
    expect(up.json.bg).toMatchObject({ type: 'image' });
    expect(up.json.assets).toHaveLength(1);
    const r = await ops(a, [{ op: 'bg', type: 'color', color: '#F1EFE9', dim: 0.5 }]);
    expect(r.json.bg).toMatchObject({ type: 'color', color: '#f1efe9', dim: 0.5, image: up.json.assets[0].id });
  });
});

describe('Website: HTML-Helfer', () => {
  it('cleanHtml bleibt bei bösartig langen Eingaben schnell (kein quadratischer Aufwand)', () => {
    for (const evil of [
      '<a '.repeat(140_000),
      '<a '.repeat(140_000) + '>',
      '<p title="'.repeat(40_000) + '>',
      `<p ${'x'.repeat(400_000)}`,
      '<ul ' + 'class='.repeat(60_000) + '>'
    ]) {
      const start = performance.now();
      const out = cleanHtml(evil);
      expect(performance.now() - start).toBeLessThan(500);
      expect(out).not.toMatch(/<a\b/);
    }
    // normale Tags mit Attributen funktionieren weiter
    expect(cleanHtml('<p class="x" data-y=\'1\'>Hallo</p>')).toBe('<p>Hallo</p>');
  });

  it('cleanHtml lässt nur erlaubte Tags ohne Attribute durch', () => {
    expect(cleanHtml('<p>a &amp; b & c < d</p>')).toBe('<p>a &amp; b &amp; c &lt; d</p>');
    expect(cleanHtml('<div>x</div><h1>y</h1>')).toBe('<p>x</p><p>y</p>');
    expect(cleanHtml('<p>offen')).toBe('<p>offen</p>');
    expect(cleanHtml('<p>a<p>b')).toBe('<p>a</p><p>b</p>');
    expect(cleanHtml('<p title="a>b">x</p>')).toBe('<p>x</p>');
    expect(cleanHtml('<STYLE>p{}</STYLE><svg><script>1</script></svg>ok')).toBe('ok');
    expect(cleanHtml('<!-- <script> -->text')).toBe('text');
    expect(cleanHtml('</p></strong>lose')).toBe('lose');
  });
  it('offene Fragen und Markdown', () => {
    expect(hasOpenQuestion('<p>Seit [Jahr bestätigen] am Markt</p>')).toBe(true);
    expect(hasOpenQuestion('<p>Ohne Fragen</p>')).toBe(false);
    expect(toMarkdown('<h2>Titel</h2><p>a <em>b</em></p><ol><li>x</li></ol>')).toBe('## Titel\n\na *b*\n\n- x');
  });
});
