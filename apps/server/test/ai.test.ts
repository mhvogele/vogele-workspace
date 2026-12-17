import { afterEach, describe, expect, it } from 'vitest';
import notes from '@vw/module-notes/server';
import { all } from '../src/db';
import { project, testApp } from './helpers';
import { enableClaude, fakeClaude } from './fixtures';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());

describe('Claude im Workspace', () => {
  it('ist ohne Schlüssel und Schalter aus; Schlüssel wird verschlüsselt gespeichert', async () => {
    t = await testApp([notes], { aiFactory: fakeClaude() });
    t.user('a@vogele.io', 'admin');
    t.user('m@vogele.io', 'member');
    const a = await t.login('a@vogele.io');
    const m = await t.login('m@vogele.io');
    const s0 = (await a.get('/api/admin/settings')).json;
    expect(s0).toMatchObject({ aiEnabled: false, aiKeySet: false, aiModel: 'claude-opus-5-5' });
    expect((await m.get('/api/admin/settings')).status).toBe(403);
    expect((await m.put('/api/admin/settings', { aiEnabled: true })).status).toBe(403);

    await a.put('/api/admin/settings', { aiEnabled: true, aiKey: 'sk-ant-geheim-1234' });
    const s1 = (await a.get('/api/admin/settings')).json;
    expect(s1).toMatchObject({ aiEnabled: true, aiKeySet: true, aiKeyHint: '…1234', aiKeySource: 'settings' });
    expect(JSON.stringify(s1)).not.toContain('geheim');
    const rows = all<{ value: string }>(t.core.db, 'SELECT value FROM settings');
    expect(rows.map((r) => r.value).join(' ')).not.toContain('sk-ant-geheim');
  });

  it('Assistent: nur VOGELE, nur wenn global und im Projekt an, mit Projektkontext', async () => {
    const calls: any[] = [];
    t = await testApp([notes], { aiFactory: fakeClaude({ text: 'Vorschlag', calls }) });
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['notes'], 'Relaunch');
    await a.post(`/api/p/${p.id}/m/notes/notes`, { title: 'Zielgruppe', body: 'Einkäufer in der Industrie' });
    const ask = () => a.post(`/api/projects/${p.id}/assistant`, { messages: [{ role: 'user', content: 'Schreib einen Claim' }] });
    expect((await ask()).status).toBe(409);
    await a.put('/api/admin/settings', { aiEnabled: true, aiKey: 'sk-ant-x' });
    expect((await ask()).status).toBe(409); // im Projekt noch aus
    await enableClaude(a, p.id);
    const r = await ask();
    expect(r.status).toBe(200);
    expect(r.json.answer).toBe('Vorschlag');
    expect(calls[0].params.system).toContain('Relaunch');
    expect(calls[0].params.system).toContain('Einkäufer in der Industrie');
    expect(calls[0].params.fallbacks).toBe('default');

    const g = await t.guest(a, p.id, { notes: 'edit' });
    expect((await g.c.post(`/api/projects/${p.id}/assistant`, { messages: [{ role: 'user', content: 'x' }] })).status).toBe(403);

    // global aus: wieder gesperrt
    await a.put('/api/admin/settings', { aiEnabled: false });
    expect((await ask()).status).toBe(409);
  });
});
