import { afterEach, describe, expect, it } from 'vitest';
import notes from '../src/server';
import { project, testApp } from '../../../apps/server/test/helpers';
import { enableClaude, fakeClaude } from '../../../apps/server/test/fixtures';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());

const base = (pid: string) => `/api/p/${pid}/m/notes`;

describe('Notizen', () => {
  it('VOGELE legt an, ändert, heftet an und löscht', async () => {
    t = await testApp([notes]);
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['notes']);
    const n = await a.post(`${base(p.id)}/notes`, { title: 'Briefing', body: '# Ziel' });
    expect(n.status).toBe(200);
    expect(n.json.createdByName).toBe('a');
    await a.post(`${base(p.id)}/notes`, { title: 'Zweite', pinned: true });
    const list = await a.get(`${base(p.id)}/notes`);
    expect(list.json.map((x: any) => x.title)).toEqual(['Zweite', 'Briefing']);
    const u = await a.put(`${base(p.id)}/notes/${n.json.id}`, { body: 'neu' });
    expect(u.json.body).toBe('neu');
    expect(u.json.title).toBe('Briefing');
    expect((await a.del(`${base(p.id)}/notes/${n.json.id}`)).status).toBe(200);
    expect((await a.get(`${base(p.id)}/notes/${n.json.id}`)).status).toBe(404);
  });

  it('Farbe und Priorität: speichern, sortieren, prüfen, im Verlauf', async () => {
    t = await testApp([notes]);
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['notes']);
    await a.post(`${base(p.id)}/notes`, { title: 'Normal' });
    const hoch = (await a.post(`${base(p.id)}/notes`, { title: 'Wichtig', color: 'rot', priority: 3 })).json;
    await a.post(`${base(p.id)}/notes`, { title: 'Mittel', priority: 2 });
    expect(hoch).toMatchObject({ color: 'rot', priority: 3 });
    // Sortierung: Priorität vor Datum
    expect((await a.get(`${base(p.id)}/notes`)).json.map((x: any) => x.title)).toEqual(['Wichtig', 'Mittel', 'Normal']);
    expect((await a.post(`${base(p.id)}/notes`, { title: 'x', color: 'pink' })).status).toBe(400);
    expect((await a.post(`${base(p.id)}/notes`, { title: 'x', priority: 7 })).status).toBe(400);
    // Nur Farbe ändern lässt den Rest unberührt
    const u = (await a.put(`${base(p.id)}/notes/${hoch.id}`, { color: 'blau' })).json;
    expect(u).toMatchObject({ color: 'blau', priority: 3, title: 'Wichtig' });
    const revs = (await a.get(`${base(p.id)}/notes/${hoch.id}/history`)).json;
    const first = revs[revs.length - 1].id;
    expect((await a.post(`${base(p.id)}/notes/${hoch.id}/restore/${first}`, {})).json.color).toBe('rot');
  });

  it('speichert bereinigtes HTML mit Listen und Checklisten', async () => {
    t = await testApp([notes]);
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['notes']);
    const body =
      '<h2>Ziel</h2><p onclick="x()">Text<script>alert(1)</script></p><ol><li>eins</li></ol><ul class="todo"><li class="done">erledigt</li><li>offen</li></ul><img src=x onerror=alert(1)>';
    const n = await a.post(`${base(p.id)}/notes`, { title: 'Liste', body });
    expect(n.json.body).toBe(
      '<h2>Ziel</h2><p>Text</p><ol><li>eins</li></ol><ul class="todo"><li class="done">erledigt</li><li>offen</li></ul>'
    );
  });

  it('alte Markdown-Notizen kommen als HTML an und bleiben nach dem Speichern HTML', async () => {
    t = await testApp([notes]);
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['notes']);
    const n = (await a.post(`${base(p.id)}/notes`, { title: 'Alt', body: 'x' })).json;
    // So lagen Notizen vor der Umstellung in der Datenbank
    t.core.db
      .prepare(`UPDATE m_notes_notes SET body = ?, format = 'md' WHERE id = ?`)
      .run('# Ziel\n\n**fett** und *kursiv*\n- eins\n- [x] fertig\n- [ ] offen', n.id);
    const old = (await a.get(`${base(p.id)}/notes/${n.id}`)).json;
    expect(old.body).toBe(
      '<h2>Ziel</h2><p><strong>fett</strong> und <em>kursiv</em></p><ul><li>eins</li></ul><ul class="todo"><li class="done">fertig</li><li>offen</li></ul>'
    );
    const pinned = (await a.put(`${base(p.id)}/notes/${n.id}`, { pinned: true, baseUpdatedAt: old.updatedAt })).json;
    expect(pinned.body).toBe(old.body);
    const saved = (await a.put(`${base(p.id)}/notes/${n.id}`, { body: old.body, baseUpdatedAt: pinned.updatedAt })).json;
    expect(saved.body).toBe(old.body);
    expect(t.core.db.prepare('SELECT format FROM m_notes_notes WHERE id = ?').get(n.id)).toEqual({ format: 'html' });
  });

  it('Kunden sehen keine internen Notizen und ändern nur eigene', async () => {
    t = await testApp([notes]);
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['notes']);
    const intern = await a.post(`${base(p.id)}/notes`, { title: 'Kalkulation', internal: true });
    const offen = await a.post(`${base(p.id)}/notes`, { title: 'Für Kunde' });

    const viewer = (await t.guest(a, p.id, { notes: 'view' })).c;
    const list = await viewer.get(`${base(p.id)}/notes`);
    expect(list.json.map((x: any) => x.title)).toEqual(['Für Kunde']);
    expect((await viewer.get(`${base(p.id)}/notes/${intern.json.id}`)).status).toBe(404);
    expect((await viewer.post(`${base(p.id)}/notes`, { title: 'x' })).status).toBe(403);

    const editor = (await t.guest(a, p.id, { notes: 'edit' })).c;
    const own = await editor.post(`${base(p.id)}/notes`, { title: 'Von Kunde', internal: true });
    expect(own.status).toBe(200);
    expect(own.json.internal).toBe(false); // Kunden können nichts intern markieren
    expect((await editor.put(`${base(p.id)}/notes/${own.json.id}`, { body: 'ok' })).status).toBe(200);
    expect((await editor.put(`${base(p.id)}/notes/${offen.json.id}`, { body: 'nein' })).status).toBe(403);
    expect((await editor.del(`${base(p.id)}/notes/${offen.json.id}`)).status).toBe(403);
  });

  it('Claude-Entwurf nur, wenn eingeschaltet', async () => {
    const calls: any[] = [];
    t = await testApp([notes], { aiFactory: fakeClaude({ text: 'Ein Text.', calls }) });
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['notes']);
    const off = await a.post(`${base(p.id)}/draft`, { instruction: 'Schreib einen Teaser' });
    expect(off.status).toBe(409);
    await enableClaude(a, p.id);
    const on = await a.post(`${base(p.id)}/draft`, { instruction: 'Schreib einen Teaser' });
    expect(on.status).toBe(200);
    expect(on.json.text).toBe('Ein Text.');
    expect(calls[0].params.model).toBe('claude-opus-5-5');
    const audit = await a.get(`/api/projects/${p.id}/audit`);
    expect(audit.json.map((x: any) => x.action)).toContain('claude.chat');
  });
});
