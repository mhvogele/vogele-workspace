import { afterEach, describe, expect, it } from 'vitest';
import approvals from '../../../modules/approvals/src/server';
import vspace from '../../../modules/vspace/src/server';
import notes from '../../../modules/notes/src/server';
import { cookieOf, project, testApp } from './helpers';
import { PNG } from './fixtures';
import type { MailMessage } from '../src/core/mail';
import { all } from '../src/db';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());
const KPW = 'kunden-passwort-123';

async function setup() {
  const sent: MailMessage[] = [];
  t = await testApp([approvals, vspace, notes], {
    mailTransport: async (_c, m) => {
      sent.push(m);
    }
  });
  t.user('a@vogele.io', 'admin', 'Admin');
  const a = await t.login('a@vogele.io');
  await a.put('/api/admin/mail', { host: 'smtp.test', port: 587, secure: false, user: '', from: 'ws@vogele.test' });
  const p1 = await project(a, ['approvals', 'vspace', 'notes'], 'Relaunch');
  const p2 = await project(a, ['approvals'], 'Messestand');
  const p3 = await project(a, ['approvals'], 'Fremdes Projekt');
  const g1 = (
    await a.post(`/api/projects/${p1.id}/guests`, {
      label: 'Kunde',
      name: 'Erika Muster',
      email: 'erika@kunde.test',
      permissions: { approvals: 'comment', vspace: 'view', notes: 'view' }
    })
  ).json.guest;
  const g2 = (
    await a.post(`/api/projects/${p2.id}/guests`, {
      label: 'Kunde',
      name: 'Erika Muster',
      email: 'Erika@Kunde.test',
      permissions: { approvals: 'view' }
    })
  ).json.guest;
  await a.post(`/api/projects/${p3.id}/guests`, {
    label: 'Andere',
    name: 'Max',
    email: 'max@andere.test',
    permissions: { approvals: 'comment' }
  });
  return { a, p1, p2, p3, g1, g2, sent };
}

/** Kundin richtet ihr Konto über den Link ein und ist danach im Portal angemeldet */
async function setupClient(url: string) {
  const token = url.split('/kunde/einrichten/')[1];
  expect((await t.client().get(`/api/portal/setup/${token}`)).json.email).toBe('erika@kunde.test');
  const res = await t.app.inject({
    method: 'POST',
    url: `/api/portal/setup/${token}`,
    headers: { 'x-vw': '1' },
    payload: { password: KPW }
  });
  expect(res.statusCode).toBe(200);
  return t.client(cookieOf(res));
}

describe('Kundenportal', () => {
  it('ein Konto für mehrere Projekte: einladen, einrichten, anmelden, nur eigene Projekte', async () => {
    const { a, p1, p2, g1, g2, sent } = await setup();
    const r1 = await a.post(`/api/projects/${p1.id}/guests/${g1.id}/portal`, { send: true });
    expect(r1.status).toBe(200);
    expect(r1.json.mailed).toBe(true);
    expect(r1.json.guest.portal).toMatchObject({ email: 'erika@kunde.test', hasPassword: false });
    expect(sent.at(-1)!.to).toBe('erika@kunde.test');
    expect(sent.at(-1)!.text).toContain('/kunde/einrichten/');
    // gleiche E-Mail (andere Schreibweise) → gleiches Konto
    const r2 = await a.post(`/api/projects/${p2.id}/guests/${g2.id}/portal`, {});
    expect(r2.json.guest.portal.email).toBe('erika@kunde.test');

    const k = await setupClient(r2.json.setupLink.url);
    // alter Link aus der ersten E-Mail ist durch den neuen ersetzt
    expect((await t.client().get(`/api/portal/setup/${r1.json.setupLink.url.split('/kunde/einrichten/')[1]}`)).status).toBe(404);

    const portal = (await k.get('/api/portal')).json;
    expect(portal.client).toMatchObject({ email: 'erika@kunde.test', name: 'Erika Muster', emailUpdates: true });
    expect(portal.projects.map((x: any) => x.name)).toEqual(['Messestand', 'Relaunch']);

    // Ohne Projekt-Sitzung keine Projektdaten
    expect((await k.get(`/api/p/${p1.id}/m/approvals/items`)).status).toBe(401);

    // Anmeldung mit E-Mail und Passwort über das normale Formular
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { 'x-vw': '1' },
      payload: { email: 'ERIKA@kunde.test', password: KPW }
    });
    expect(login.json()).toEqual({ ok: true, portal: true });
    const k2 = t.client(cookieOf(login));
    expect((await k2.get('/api/me')).json.client.email).toBe('erika@kunde.test');
    const wrong = await t.app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { 'x-vw': '1' },
      payload: { email: 'erika@kunde.test', password: 'falsch-falsch-1' }
    });
    expect(wrong.statusCode).toBe(401);
  });

  it('Projekt öffnen gibt die Rechte des Zugangs; fremde Zugänge sind nicht erreichbar', async () => {
    const { a, p1, p3, g1 } = await setup();
    const k = await setupClient((await a.post(`/api/projects/${p1.id}/guests/${g1.id}/portal`, {})).json.setupLink.url);
    const others = (await a.get(`/api/projects/${p3.id}/guests`)).json;
    expect((await k.post(`/api/portal/enter/${others[0].id}`)).status).toBe(404);

    const enter = await t.app.inject({ method: 'POST', url: `/api/portal/enter/${g1.id}`, headers: { 'x-vw': '1', cookie: k.cookie } });
    expect(enter.json()).toEqual({ slug: p1.slug });
    const both = t.client(`${k.cookie}; ${cookieOf(enter)}`);
    expect((await both.get(`/api/p/${p1.id}/m/approvals/items`)).status).toBe(200);
    expect([403, 404]).toContain((await both.get(`/api/p/${p3.id}/m/approvals/items`)).status);
    const me = (await both.get('/api/me')).json;
    expect(me.principal).toMatchObject({ kind: 'guest', projectId: p1.id });
    expect(me.client.email).toBe('erika@kunde.test');

    // Aus dem Portal entfernt: Projekt verschwindet, Sitzung im Projekt endet
    await a.del(`/api/projects/${p1.id}/guests/${g1.id}/portal`);
    expect((await k.get('/api/portal')).json.projects).toEqual([]);
    expect((await both.get(`/api/p/${p1.id}/m/approvals/items`)).status).toBe(401);
    // Abmelden beendet auch das Portal
    await both.post('/api/logout');
  });

  it('„Neu seit dem letzten Besuch“ und E-Mails an Kunden nach Einstellung', async () => {
    const { a, p1, g1, sent } = await setup();
    const k = await setupClient((await a.post(`/api/projects/${p1.id}/guests/${g1.id}/portal`, {})).json.setupLink.url);
    const base = `/api/p/${p1.id}/m/approvals`;
    const item = (await a.post(`${base}/items`, { title: 'Logo' })).json;
    sent.length = 0;
    await a.upload(`${base}/items/${item.id}/versions`, [{ name: 'logo.png', mime: 'image/png', data: PNG }]);
    await t.core.notifier.flush();
    expect(sent.map((m) => m.to)).toEqual(['erika@kunde.test']);
    expect(sent[0].subject).toBe('[Relaunch] Logo: Version 1 zur Freigabe');
    expect(sent[0].text).toContain('https://ws.test/portal');

    let proj = (await k.get('/api/portal')).json.projects[0];
    expect(proj.lastVisit).toBeNull();
    expect(proj.items).toEqual([
      { moduleId: 'approvals', moduleName: 'Freigaben', label: 'Entwurf wartet auf Ihre Freigabe', count: 1, path: `/${item.id}` }
    ]);

    await k.post(`/api/portal/enter/${g1.id}`);
    proj = (await k.get('/api/portal')).json.projects[0];
    expect(proj.lastVisit).not.toBeNull();
    expect(proj.items.find((x: any) => x.label.includes('Entwurfsversion'))).toBeUndefined();

    await new Promise((r) => setTimeout(r, 5));
    await a.upload(`${base}/items/${item.id}/versions`, [{ name: 'logo2.png', mime: 'image/png', data: PNG }]);
    const deck = (await a.post(`/api/p/${p1.id}/m/vspace/decks`, { title: 'Pitch', clientName: 'Kunde' })).json;
    await a.post(`/api/p/${p1.id}/m/vspace/decks/${deck.id}/share`, { visible: true });
    await a.post(`/api/p/${p1.id}/m/notes/notes`, { title: 'Intern', body: '<p>x</p>', internal: true });
    proj = (await k.get('/api/portal')).json.projects[0];
    expect(proj.items.map((x: any) => `${x.count} ${x.label}`)).toEqual([
      '1 Entwurf wartet auf Ihre Freigabe',
      '1 neue Entwurfsversion',
      '1 neue oder geänderte Präsentation'
    ]);

    // E-Mails abschalten
    await k.patch('/api/portal/me', { emailUpdates: false });
    sent.length = 0;
    const item2 = (await a.post(`${base}/items`, { title: 'Flyer' })).json;
    await a.upload(`${base}/items/${item2.id}/versions`, [{ name: 'f.png', mime: 'image/png', data: PNG }]);
    await t.core.notifier.flush();
    expect(sent).toEqual([]);
  });

  it('Passwort vergessen verrät nichts; Einladung nur mit E-Mail und nicht für VOGELE-Adressen', async () => {
    const { a, p1, g1, sent } = await setup();
    await a.post(`/api/projects/${p1.id}/guests/${g1.id}/portal`, {});
    sent.length = 0;
    const r1 = await t.client().post('/api/portal/forgot', { email: 'erika@kunde.test' });
    const r2 = await t.client().post('/api/portal/forgot', { email: 'niemand@kunde.test' });
    expect(r1.json).toEqual(r2.json);
    await t.core.notifier.flush();
    await new Promise((r) => setTimeout(r, 10));
    expect(sent.map((m) => m.to)).toEqual(['erika@kunde.test']);
    // Reset-Link gilt nur kurz
    expect(sent[0].text).toContain('gültig 2 Stunden');
    const [exp] = all<{ setup_expires_at: string }>(t.core.db, 'SELECT setup_expires_at FROM clients WHERE email = ?', 'erika@kunde.test');
    expect(new Date(exp.setup_expires_at).getTime() - Date.now()).toBeLessThan(2 * 36e5 + 60_000);

    const noMail = (await a.post(`/api/projects/${p1.id}/guests`, { label: 'Ohne', permissions: { approvals: 'view' } })).json.guest;
    expect((await a.post(`/api/projects/${p1.id}/guests/${noMail.id}/portal`, {})).status).toBe(400);
    expect((await a.post(`/api/projects/${p1.id}/guests/${noMail.id}/portal`, { email: 'a@vogele.io' })).status).toBe(409);
    expect((await t.client().get('/api/portal')).status).toBe(401);
  });

  it('Passwortwechsel beendet alle anderen Portal-Sitzungen, die eigene bleibt', async () => {
    const { a, p1, g1 } = await setup();
    const r = await a.post(`/api/projects/${p1.id}/guests/${g1.id}/portal`, {});
    const own = await setupClient(r.json.setupLink.url);
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { 'x-vw': '1' },
      payload: { email: 'erika@kunde.test', password: KPW }
    });
    const other = t.client(cookieOf(login));
    expect((await other.get('/api/portal')).status).toBe(200);
    expect((await own.post('/api/portal/password', { current: KPW, next: 'ganz-neues-passwort-456' })).status).toBe(200);
    expect((await other.get('/api/portal')).status).toBe(401);
    expect((await own.get('/api/portal')).status).toBe(200);
  });
});
