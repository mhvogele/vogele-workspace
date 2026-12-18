import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import vspace from '../src/server';
import { cleanText, renderHtml, titleFromFile } from '../src/config';
import { loadFramework, parseTeam, splitConfig } from '../src/framework';
import { crc32 } from '../src/zip';
import { project, testApp } from '../../../apps/server/test/helpers';
import { enableClaude, fakeClaude, JPG } from '../../../apps/server/test/fixtures';

const ASSETS = path.join(__dirname, '..', 'assets');
const FW_HTML = readFileSync(path.join(ASSETS, 'framework', 'index.html'), 'utf8');

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());
const base = (pid: string) => `/api/p/${pid}/m/vspace`;

/** Liest CONFIG aus fertigem HTML */
const configOf = (html: string) => {
  const { config } = splitConfig(html);
  return JSON.parse(config.replace(/^const CONFIG = /, '').replace(/;$/, ''));
};

async function setup() {
  t = await testApp([vspace]);
  t.user('a@vogele.io', 'admin', 'Manuel');
  const a = await t.login('a@vogele.io');
  const p = await project(a, ['vspace']);
  const d = await a.post(`${base(p.id)}/decks`, { title: 'Markenstrategie', clientName: 'GTG', contact: 'mh' });
  expect(d.status).toBe(200);
  return { a, p, d: d.json };
}

describe('Framework bleibt unverändert', () => {
  it('Prüfsumme der eingefrorenen Kopie stimmt', () => {
    const fw = loadFramework(ASSETS);
    expect(fw.version).toBe('v02');
    expect(fw.files.has('audio/ambient3.mp3')).toBe(true);
    expect(fw.files.has('img/team/mh.jpg')).toBe(true);
  });

  it('Windows-Zeilenenden (CRLF nach git checkout) ändern die Prüfsumme nicht', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vw-fw-'));
    try {
      cpSync(ASSETS, dir, { recursive: true });
      writeFileSync(path.join(dir, 'framework', 'index.html'), FW_HTML.replace(/\n/g, '\r\n'));
      expect(loadFramework(dir).version).toBe('v02');
      // Eine echte Änderung fällt weiter auf
      writeFileSync(path.join(dir, 'framework', 'index.html'), FW_HTML.replace('</body>', '<!-- x --></body>'));
      expect(() => loadFramework(dir)).toThrow(/Prüfsumme/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('liest das Team aus dem Framework', () => {
    const team = parseTeam(FW_HTML);
    expect(team.map((x) => x.key)).toEqual(['mv', 'tb', 'pd', 'mh', 'sl', 'sr']);
    expect(team.find((x) => x.key === 'mh')?.name).toBe('Manuel Hinke');
  });

  it('ersetzt nur den CONFIG-Block, alles andere bleibt Byte für Byte gleich', () => {
    const { before, after } = splitConfig(FW_HTML);
    const html = renderHtml(before, after, { id: 'x', stations: [{ type: 'welcome', text: '</script><script>alert(1)</script>' }] });
    expect(html.startsWith(before)).toBe(true);
    expect(html.endsWith(after)).toBe(true);
    // kein vorzeitiges Ende des Skripts durch Text
    expect(html.slice(before.length, html.length - after.length)).not.toContain('</script>');
    expect(configOf(html).stations[0].text).toBe('</script><script>alert(1)</script>');
  });

  it('macht aus Dateinamen lesbare Folientitel', () => {
    expect(titleFromFile('01 Titel_Seite.PNG')).toBe('Titel Seite');
    expect(titleFromFile('123.png')).toBe('Folie');
  });

  it('lässt nur die erlaubte Auszeichnung durch', () => {
    expect(
      cleanText(`<b>fett</b> <em class='l'>x</em> <span class="lt">y</span><br> <img src=x onerror=alert(1)> <span style="x">z</span>`)
    ).toBe(`<b>fett</b> <em class='l'>x</em> <span class='lt'>y</span><br> &lt;img src=x onerror=alert(1)&gt; <span>z</span>`);
  });

  it('CRC32 stimmt (ZIP)', () => {
    expect(crc32(Buffer.from('123456789')).toString(16)).toBe('cbf43926');
  });
});

describe('V-SPACE im Workspace', () => {
  it('legt eine Präsentation an und liefert das Framework mit eigenem CONFIG aus', async () => {
    const { a, p, d } = await setup();
    expect(d.stations.map((s: any) => s.type)).toEqual(['welcome', 'cx', 'outro']);
    expect(d.contact).toBe('mh');
    const info = (await a.get(`${base(p.id)}/info`)).json;
    expect(info.framework.version).toBe('v02');
    expect(info.team).toHaveLength(6);

    const view = await a.get(d.viewUrl);
    expect(view.status).toBe(200);
    expect(view.headers['content-type']).toContain('text/html');
    expect(view.headers['x-robots-tag']).toBe('noindex, nofollow');
    const { before, after } = splitConfig(FW_HTML);
    expect(view.body.startsWith(before) && view.body.endsWith(after)).toBe(true);
    const cfg = configOf(view.body);
    expect(cfg.client).toEqual({ name: 'GTG', project: 'Markenstrategie', logo: '', accent: '' });
    expect(cfg.contact).toBe('mh');
    expect(cfg.id).toMatch(/^gtg-\d{4}-\d{2}-/);

    expect((await a.get(`${d.viewUrl}audio/ambient3.mp3`)).headers['content-type']).toBe('audio/mpeg');
    expect((await a.get(`${d.viewUrl}../../../files`)).status).toBe(404);
    expect((await a.get(`${d.viewUrl}secret.txt`)).status).toBe(404);
  });

  it('prüft Stationen: Begrüßung zuerst, Abschluss zuletzt, nur bekannte Bilder', async () => {
    const { a, p, d } = await setup();
    const put = (stations: any[], extra = {}) => a.put(`${base(p.id)}/decks/${d.id}`, { ...d, ...extra, stations });
    const [w, cx, o] = d.stations;
    expect((await put([cx, w, o])).status).toBe(400);
    expect((await put([w, cx])).status).toBe(400);
    expect((await put([w, { ...cx, image: 'img/gibtsnicht.jpg' }, o])).status).toBe(400);
    expect((await put([w, cx, o], { contact: 'zz' })).status).toBe(400);
    expect((await put([w, { ...cx, layout: 'split', image: 'img/platzhalter.jpg' }, o])).status).toBe(200);
  });

  it('Bilder hochladen, verwenden und exportieren', async () => {
    const { a, p, d } = await setup();
    const up = await a.upload(`${base(p.id)}/decks/${d.id}/images`, [{ name: 'foto.jpg', mime: 'image/jpeg', data: JPG }]);
    expect(up.status).toBe(200);
    const img = up.json[0].path;
    const [w, cx, o] = d.stations;
    const saved = await a.put(`${base(p.id)}/decks/${d.id}`, { ...d, stations: [w, { ...cx, layout: 'split', image: img }, o] });
    expect(saved.status).toBe(200);
    expect((await a.get(`${d.viewUrl}${img}`)).headers['content-type']).toBe('image/jpeg');
    // verwendetes Bild kann nicht gelöscht werden
    expect((await a.del(`${base(p.id)}/decks/${d.id}/images/${saved.json.images[0].id}`)).status).toBe(400);

    const z = await a.get(`${base(p.id)}/decks/${d.id}/export.zip`);
    expect(z.status).toBe(200);
    expect(z.headers['content-type']).toBe('application/zip');
    const names = listZip(z.raw);
    const folder = names[0].split('/')[0];
    expect(folder).toMatch(/^\d{4}-\d{2}-markenstrategie$/);
    expect(names).toContain(`${folder}/index.html`);
    expect(names).toContain(`${folder}/meta.json`);
    expect(names).toContain(`${folder}/${img}`);
    expect(names).toContain(`${folder}/audio/ambient3.mp3`);
    expect(names).toContain(`${folder}/img/team/mh.jpg`);
    expect(names).not.toContain(`${folder}/img/platzhalter.jpg`);
  });

  it('Bildfolien: hochgeladene PNGs werden ganze Folien, im CONFIG, in der Auslieferung und im Export', async () => {
    const { a, p, d } = await setup();
    const PNG = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
      'hex'
    );
    const up = await a.upload(`${base(p.id)}/decks/${d.id}/images`, [{ name: '02_Moodboard-final.png', mime: 'image/png', data: PNG }]);
    expect(up.status).toBe(200);
    const src = up.json[0].path;
    const [w, cx, o] = d.stations;
    const slide = { type: 'image', title: titleFromFile(up.json[0].name), kicker: '', headline: '', src };
    expect(slide.title).toBe('Moodboard final');
    const saved = await a.put(`${base(p.id)}/decks/${d.id}`, { ...d, stations: [w, cx, slide, o] });
    expect(saved.status).toBe(200);
    expect(saved.json.stations[2]).toMatchObject({ type: 'image', src });
    const cfg = configOf((await a.get(d.viewUrl)).body);
    expect(cfg.stations[2]).toMatchObject({ type: 'image', src, title: 'Moodboard final' });
    expect((await a.get(`${d.viewUrl}${src}`)).headers['content-type']).toBe('image/png');
    // unbekannte Bilder und Pfad-Tricks werden abgelehnt
    expect(
      (await a.put(`${base(p.id)}/decks/${d.id}`, { ...saved.json, stations: [w, { ...slide, src: 'img/gibtsnicht.png' }, o] })).status
    ).toBe(400);
    expect(
      (await a.put(`${base(p.id)}/decks/${d.id}`, { ...saved.json, stations: [w, { ...slide, src: '../config.php' }, o] })).status
    ).toBe(400);
    // verwendetes Bild bleibt geschützt und kommt in den Export
    expect((await a.del(`${base(p.id)}/decks/${d.id}/images/${saved.json.images[0].id}`)).status).toBe(400);
    const names = listZip((await a.get(`${base(p.id)}/decks/${d.id}/export.zip`)).raw);
    expect(names.some((n) => n.endsWith(`/${src}`))).toBe(true);
  });

  it('Kunden sehen nur freigeschaltete Präsentationen; öffentlicher Link mit Ablauf', async () => {
    const { a, p, d } = await setup();
    const g = (await t.guest(a, p.id, { vspace: 'view' })).c;
    expect((await g.get(`${base(p.id)}/decks`)).json).toEqual([]);
    expect((await g.get(d.viewUrl)).status).toBe(404);
    await a.post(`${base(p.id)}/decks/${d.id}/share`, { visible: true });
    const list = (await g.get(`${base(p.id)}/decks`)).json;
    expect(list).toHaveLength(1);
    expect(list[0].shareUrl).toBeUndefined();
    expect((await g.get(d.viewUrl)).status).toBe(200);
    expect((await g.put(`${base(p.id)}/decks/${d.id}`, d)).status).toBe(403);

    const s = (await a.post(`${base(p.id)}/decks/${d.id}/share`, { link: 'create' })).json;
    const path = new URL(s.shareUrl).pathname;
    const anon = t.client();
    expect((await anon.get(path)).status).toBe(200);
    expect((await anon.get(`${path}fog/fog0.webp`)).status).toBe(200);
    await a.post(`${base(p.id)}/decks/${d.id}/share`, { expiresAt: '2000-01-01T00:00:00.000Z' });
    expect((await anon.get(path)).status).toBe(410);
    await a.post(`${base(p.id)}/decks/${d.id}/share`, { link: 'remove', expiresAt: null });
    expect((await anon.get(path)).status).toBe(404);
  });

  it('Claude entwirft Stationen, die direkt gespeichert werden können', async () => {
    t = await testApp([vspace], {
      aiFactory: fakeClaude({
        parsed: () => ({
          welcome: { headline: 'Willkommen', text: 'Schön, dass Sie da sind.' },
          slides: [
            {
              layout: 'text',
              title: 'Ziel',
              kicker: 'Ziel',
              headline: 'Was wir wollen',
              lead: 'Kurz:',
              body: ['<b>Klarheit</b>'],
              formula: ''
            },
            { layout: 'split', title: 'Bild', kicker: 'Bild', headline: 'Ein Bild', lead: '', body: ['Text'], formula: 'A = B' }
          ],
          outro: { headline: 'Danke', text: 'Bis bald.' }
        })
      })
    });
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['vspace']);
    const d = (await a.post(`${base(p.id)}/decks`, { title: 'X', clientName: 'Y' })).json;
    expect((await a.post(`${base(p.id)}/decks/${d.id}/draft`, { briefing: 'Eine Präsentation zur Markenstrategie' })).status).toBe(409);
    await enableClaude(a, p.id);
    const draft = await a.post(`${base(p.id)}/decks/${d.id}/draft`, { briefing: 'Eine Präsentation zur Markenstrategie' });
    expect(draft.status).toBe(200);
    expect(draft.json.stations.map((s: any) => s.type)).toEqual(['welcome', 'cx', 'cx', 'outro']);
    expect(draft.json.stations[2].image).toBe('img/platzhalter.jpg');
    expect((await a.put(`${base(p.id)}/decks/${d.id}`, { ...d, stations: draft.json.stations })).status).toBe(200);
  });
});

describe('V-SPACE Angriffe und Kopien', () => {
  it('V-07: Pfad-Tricks in der Auslieferung führen nicht aus dem Framework heraus', async () => {
    const { a, p, d } = await setup();
    const share = (await a.post(`${base(p.id)}/decks/${d.id}/share`, { link: 'create' })).json.shareUrl as string;
    const pub = new URL(share).pathname;
    const anon = t.client();
    for (const trick of [
      '../../../../package.json',
      '..%2f..%2f..%2fpackage.json',
      '%2e%2e/%2e%2e/FRAMEWORK.json',
      'img/../../src/server.ts',
      '/etc/passwd',
      'img/%00.jpg',
      '....//....//package.json'
    ]) {
      for (const url of [`${base(p.id)}/decks/${d.id}/view/${trick}`, `${pub}${trick}`]) {
        const r = url.startsWith('/api/public') ? await anon.get(url) : await a.get(url);
        expect([400, 404], url).toContain(r.status);
        expect(r.body).not.toMatch(/"name": "|root:|defineServerModule/);
      }
    }
    expect((await anon.get(`${pub}audio/ambient3.mp3`)).status).toBe(200);
  });

  it('Angriff: HTML mit Bild-Dateityp wird beim Hochladen abgelehnt', async () => {
    const { a, p, d } = await setup();
    const r = await a.upload(`${base(p.id)}/decks/${d.id}/images`, [
      { name: 'evil.png', mime: 'image/png', data: Buffer.from('<html><script>alert(1)</script>') }
    ]);
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/kein gültiges Bild/);
    expect((await a.get(`${base(p.id)}/decks/${d.id}`)).json.images).toHaveLength(0);
  });

  it('V-09: Kopie hat eigene Bilder, Löschen der Kopie lässt das Original unberührt', async () => {
    const { a, p, d } = await setup();
    await a.upload(`${base(p.id)}/decks/${d.id}/images`, [{ name: 'foto.jpg', mime: 'image/jpeg', data: JPG }]);
    const copy = (await a.post(`${base(p.id)}/decks/${d.id}/duplicate`)).json;
    const orig = (await a.get(`${base(p.id)}/decks/${d.id}`)).json;
    expect(copy.images).toHaveLength(1);
    expect(copy.images[0].id).not.toBe(orig.images[0].id);
    const fileOf = (iid: string) =>
      (t.core.db.prepare('SELECT file_id FROM m_vspace_images WHERE id = ?').get(iid) as { file_id: string }).file_id;
    expect(fileOf(copy.images[0].id)).not.toBe(fileOf(orig.images[0].id));
    expect((await a.del(`${base(p.id)}/decks/${copy.id}`)).status).toBe(200);
    expect((await a.get(orig.images[0].url)).status).toBe(200);
    expect((await a.get(`/api/files/${fileOf(orig.images[0].id)}`)).status).toBe(200);
  });
});

/** Dateinamen aus dem zentralen Verzeichnis eines ZIP lesen */
function listZip(buf: Buffer): string[] {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let off = buf.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const len = buf.readUInt16LE(off + 28);
    const extra = buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
    names.push(buf.subarray(off + 46, off + 46 + len).toString('utf8'));
    off += 46 + len + extra;
  }
  return names;
}
