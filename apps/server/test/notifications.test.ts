import { afterEach, describe, expect, it } from 'vitest';
import approvals from '../../../modules/approvals/src/server';
import website from '../../../modules/website/src/server';
import notes from '../../../modules/notes/src/server';
import { project, testApp } from './helpers';
import { PNG } from './fixtures';
import type { MailMessage, SmtpConfig } from '../src/core/mail';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());
const ap = (pid: string) => `/api/p/${pid}/m/approvals`;

async function setup() {
  const sent: { cfg: SmtpConfig; msg: MailMessage }[] = [];
  t = await testApp([approvals, website, notes], {
    mailTransport: async (cfg, msg) => {
      sent.push({ cfg, msg });
    }
  });
  t.user('a@vogele.io', 'admin', 'Admin');
  t.user('m@vogele.io', 'member', 'Mia');
  t.user('x@vogele.io', 'member', 'Xaver'); // nicht im Projekt
  const a = await t.login('a@vogele.io');
  const m = await t.login('m@vogele.io');
  const x = await t.login('x@vogele.io');
  const p = await project(a, ['approvals', 'website', 'notes']);
  const mid = (await a.get('/api/users')).json.find((u: any) => u.email === 'm@vogele.io').id;
  expect((await a.put(`/api/projects/${p.id}/members`, { userIds: [mid] })).status).toBe(200);
  const item = (await a.post(`${ap(p.id)}/items`, { title: 'Logo-Entwurf' })).json;
  const v1 = (await a.upload(`${ap(p.id)}/items/${item.id}/versions`, [{ name: 'logo.png', mime: 'image/png', data: PNG }])).json;
  const kunde = (await t.guest(a, p.id, { approvals: 'comment', website: 'edit', notes: 'edit' })).c;
  return { a, m, x, p, item, v1, kunde, sent };
}

const decide = (c: any, pid: string, item: any, v: any, decision = 'approved') =>
  c.post(`${ap(pid)}/items/${item.id}/decide`, {
    versionId: v.id,
    decision,
    comment: decision === 'changes' ? 'Bitte größer' : '',
    name: 'Erika Muster',
    confirm: true
  });

describe('Benachrichtigungen', () => {
  it('Freigabe durch den Kunden: Glocke für Projektleute, nicht für Fremde und nicht für den Auslöser', async () => {
    const { a, m, x, p, item, v1, kunde } = await setup();
    // Mia bekommt die neue Version, die Admin hochgeladen hat; Admin selbst nicht
    expect((await m.get('/api/notifications')).json.items.map((n: any) => n.type)).toEqual(['approvals.version']);
    expect((await a.get('/api/notifications')).json.unread).toBe(0);

    expect((await decide(kunde, p.id, item, v1)).status).toBe(200);
    const list = (await a.get('/api/notifications')).json;
    expect(list.unread).toBe(1);
    expect(list.items[0]).toMatchObject({
      type: 'approvals.decided',
      title: 'Logo-Entwurf wurde freigegeben',
      link: `/p/${p.slug}/approvals/${item.id}`,
      read: false,
      projectName: 'Testprojekt'
    });
    expect(list.items[0].body).toContain('Erika Muster');
    expect((await x.get('/api/notifications')).json.items).toEqual([]);

    // Kunden haben keine Glocke (noch kein Portal)
    expect((await kunde.get('/api/notifications')).status).toBe(403);

    // Gelesen markieren: nur eigene
    const id = list.items[0].id;
    await m.post('/api/notifications/read', { ids: [id] });
    expect((await a.get('/api/notifications')).json.unread).toBe(1);
    expect((await a.post('/api/notifications/read', { ids: [id] })).json).toBe(0);
    expect((await a.get('/api/notifications')).json.items[0].read).toBe(true);
    await m.post('/api/notifications/read', { all: true });
    expect((await m.get('/api/notifications')).json.unread).toBe(0);
  });

  it('E-Mail nur mit eingerichtetem Versand und nach den eigenen Einstellungen', async () => {
    const { a, m, p, item, v1, kunde, sent } = await setup();
    await decide(kunde, p.id, item, v1, 'changes');
    await t.core.notifier.flush();
    expect(sent).toHaveLength(0); // Versand nicht eingerichtet

    // Nur Admin darf einrichten; Passwort wird nie zurückgegeben
    expect(
      (await m.put('/api/admin/mail', { host: 'smtp.test', port: 587, secure: false, user: 'ws', from: 'ws@vogele.test', pass: 'pw' }))
        .status
    ).toBe(403);
    expect(
      (
        await a.put('/api/admin/mail', {
          host: 'smtp.test',
          port: 587,
          secure: false,
          user: 'ws',
          from: 'VOGELE Workspace <ws@vogele.test>',
          pass: 'pw-123'
        })
      ).status
    ).toBe(200);
    const cfg = (await a.get('/api/admin/mail')).json;
    expect(cfg).toMatchObject({ host: 'smtp.test', passSet: true, enabled: true, source: 'settings' });
    expect(JSON.stringify(cfg)).not.toContain('pw-123');
    expect((await a.put('/api/admin/mail', { host: 'smtp.test<script>', port: 587, secure: false, user: '', from: '' })).status).toBe(400);

    const test = await a.post('/api/admin/mail/test');
    expect(test.json).toMatchObject({ ok: true, to: 'a@vogele.io' });
    expect(sent.at(-1)!.cfg.pass).toBe('pw-123');
    sent.length = 0;

    // Mia schaltet E-Mails für Entscheidungen ab
    const s = (await m.get('/api/me/notification-settings')).json;
    expect(s.mailEnabled).toBe(true);
    const decided = s.types.find((x: any) => x.type === 'approvals.decided');
    expect(decided).toMatchObject({ inApp: true, email: true, module: 'Freigaben' });
    expect(s.types.find((x: any) => x.type === 'approvals.mark')).toMatchObject({ inApp: true, email: false });
    await m.put('/api/me/notification-settings', {
      prefs: [
        { type: 'approvals.decided', inApp: false, email: false },
        { type: 'gibts.nicht', inApp: true, email: true }
      ]
    });

    const v2 = (await a.upload(`${ap(p.id)}/items/${item.id}/versions`, [{ name: 'logo2.png', mime: 'image/png', data: PNG }])).json;
    const before = (await m.get('/api/notifications')).json.items.length;
    await decide(kunde, p.id, item, v2);
    await t.core.notifier.flush();
    expect(sent.map((x) => x.msg.to)).toEqual(['a@vogele.io']);
    expect(sent[0].msg.subject).toBe('[Testprojekt] Logo-Entwurf wurde freigegeben');
    expect(sent[0].msg.text).toContain(`https://ws.test/p/${p.slug}/approvals/${item.id}`);
    expect(sent[0].msg.html).not.toContain('<script');
    expect((await m.get('/api/notifications')).json.items.length).toBe(before); // abgeschaltet: nichts in der Glocke
  });

  it('fasst viele Änderungen am selben Ding zusammen und maskiert Inhalte in der E-Mail', async () => {
    const { a, p, item, v1, kunde, sent } = await setup();
    await a.put('/api/admin/mail', { host: 'smtp.test', port: 465, secure: true, user: '', from: 'ws@vogele.test' });
    await a.put('/api/me/notification-settings', { prefs: [{ type: 'approvals.mark', inApp: true, email: true }] });
    for (const text of ['<b>eins</b>', 'zwei', 'drei']) {
      expect((await kunde.post(`${ap(p.id)}/versions/${v1.id}/marks`, { x: 0.1, y: 0.1, text })).status).toBe(200);
    }
    await t.core.notifier.flush();
    const marks = (await a.get('/api/notifications')).json.items.filter((n: any) => n.type === 'approvals.mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ count: 3, body: 'drei' });
    expect(sent).toHaveLength(1);
    expect(sent[0].msg.html).toContain('&lt;b&gt;eins&lt;/b&gt;');

    // Nach dem Lesen beginnt eine neue Gruppe
    await a.post('/api/notifications/read', { all: true });
    await kunde.post(`${ap(p.id)}/versions/${v1.id}/marks`, { x: 0.2, y: 0.2, text: 'vier' });
    expect((await a.get('/api/notifications')).json.unread).toBe(1);
    void item;
  });

  it('Kunde ändert Website-Text oder Notiz: Glocke für VOGELE, eigene Änderungen von VOGELE nicht', async () => {
    const { a, m, p, kunde } = await setup();
    const site = (await a.get(`/api/p/${p.id}/m/website/site`)).json;
    const page = site.pages[0];
    const add = await a.post(`/api/p/${p.id}/m/website/ops`, { ops: [{ op: 'block.add', pageId: page.id, index: 0, label: 'Hero' }] });
    expect(add.status).toBe(200);
    const block = (await a.get(`/api/p/${p.id}/m/website/site`)).json.blocks.find((b: any) => b.label === 'Hero');
    expect((await m.put(`/api/p/${p.id}/m/website/blocks/${block.id}/text`, { html: '<p>VOGELE</p>' })).status).toBe(200);
    expect((await a.get('/api/notifications')).json.items.filter((n: any) => n.type === 'website.guest-text')).toHaveLength(0);
    const r = await kunde.put(`/api/p/${p.id}/m/website/blocks/${block.id}/text`, { html: '<p>Kunde</p>' });
    expect(r.status).toBe(200);
    const n = (await a.get('/api/notifications')).json.items.find((x: any) => x.type === 'website.guest-text');
    expect(n.title).toBe('Erika Muster hat „Hero“ geändert');

    const note = await kunde.post(`/api/p/${p.id}/m/notes/notes`, { title: 'Idee', body: '<p>x</p>' });
    expect(note.status).toBe(200);
    const nn = (await m.get('/api/notifications')).json.items.find((x: any) => x.type === 'notes.guest-note');
    expect(nn).toMatchObject({ title: 'Erika Muster hat eine Notiz angelegt: Idee', link: `/p/${p.slug}/notes/${note.json.id}` });
  });

  it('Einstellungen und Glocke nur für angemeldete VOGELE-Konten', async () => {
    t = await testApp([approvals]);
    const anon = t.client();
    expect((await anon.get('/api/notifications')).status).toBe(401);
    expect((await anon.get('/api/me/notification-settings')).status).toBe(401);
    expect((await anon.post('/api/admin/mail/test')).status).toBe(401);
  });

  it('Testversand ohne Einrichtung meldet verständlich, Fehler des Servers kommen als 502', async () => {
    t = await testApp([approvals], {
      mailTransport: async () => {
        throw new Error('535 Authentication failed');
      }
    });
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const r = await a.post('/api/admin/mail/test');
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/nicht eingerichtet/);
    await a.put('/api/admin/mail', { host: 'smtp.test', port: 587, secure: false, user: 'u', from: 'ws@vogele.test', pass: 'x' });
    const f = await a.post('/api/admin/mail/test');
    expect(f.status).toBe(502);
    expect(f.json.error).toContain('535');
  });
});
