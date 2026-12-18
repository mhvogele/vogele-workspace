import { describe, expect, it, afterEach } from 'vitest';
import { defineServerModule } from '@vw/sdk/server';
import { z } from 'zod';
import { testApp, project, PW } from './helpers';
import { assertOwnTables } from '../src/db';
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from '../src/core/security';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());

/** Kleines Testmodul, um die Modul-Laufzeit zu prüfen */
const echo = defineServerModule({
  id: 'echo',
  name: 'Echo',
  version: '1.0.0',
  description: 'Test',
  icon: 'x',
  guestLevels: ['view', 'comment'],
  migrations: [{ id: '001', sql: 'CREATE TABLE m_echo_items (id TEXT PRIMARY KEY, project_id TEXT, text TEXT)' }],
  routes(r, ctx) {
    r.get('/items', { level: 'view' }, (req) => ctx.db.all('SELECT * FROM m_echo_items WHERE project_id = ?', req.projectId));
    r.post('/items', { level: 'comment', body: z.object({ text: z.string().min(1) }) }, (req) => {
      ctx.db.run('INSERT INTO m_echo_items VALUES (?, ?, ?)', String(Math.random()), req.projectId, req.body.text);
      return { level: req.level };
    });
    r.post('/admin-only', { level: 'manage' }, () => ({ ok: true }));
    r.get('/steal', { level: 'view' }, () => ctx.db.all('SELECT * FROM users'));
    r.upload('/file', { level: 'comment', accept: ['image/*'] }, (req, files) =>
      ctx.files.save({
        projectId: req.projectId,
        name: files[0].name,
        mime: files[0].mime,
        data: files[0].data,
        createdBy: req.principal.id
      })
    );
  },
  publicRoutes(r) {
    r.get('/hello/:name', (req) => ({ hello: req.params.name }));
  }
});

describe('Sicherheit', () => {
  it('hasht und prüft Passwörter', () => {
    const h = hashPassword('ein-langes-passwort');
    expect(verifyPassword('ein-langes-passwort', h)).toBe(true);
    expect(verifyPassword('falsch-falsch-falsch', h)).toBe(false);
    expect(verifyPassword('x', null)).toBe(false);
  });
  it('verschlüsselt Geheimnisse umkehrbar', () => {
    const secret = 'x'.repeat(40);
    const box = encryptSecret('sk-ant-123', secret);
    expect(box).not.toContain('sk-ant');
    expect(decryptSecret(box, secret)).toBe('sk-ant-123');
    expect(() => decryptSecret(box, 'y'.repeat(40))).toThrow();
  });
  it('sperrt Modul-SQL auf fremde Tabellen', () => {
    expect(() => assertOwnTables('SELECT * FROM m_notes_notes n JOIN m_notes_x x ON x.id = n.id', 'm_notes_')).not.toThrow();
    expect(() => assertOwnTables('SELECT * FROM users', 'm_notes_')).toThrow(/fremde Tabelle/);
    expect(() => assertOwnTables('DELETE FROM sessions', 'm_notes_')).toThrow();
    expect(() => assertOwnTables("INSERT INTO m_notes_a VALUES ('from users')", 'm_notes_')).not.toThrow();
    expect(() => assertOwnTables('CREATE INDEX i ON projects(id)', 'm_notes_')).toThrow();
    expect(() => assertOwnTables('CREATE TABLE m_notes_a (p TEXT REFERENCES projects(id))', 'm_notes_')).toThrow();
    expect(() =>
      assertOwnTables('INSERT INTO m_notes_a (a) VALUES (1) ON CONFLICT(a) DO UPDATE SET a = excluded.a', 'm_notes_')
    ).not.toThrow();
  });
  it('lehnt Module ab, deren Migrationen fremde Tabellen anfassen', async () => {
    const bad = defineServerModule({ ...echo, id: 'bad', migrations: [{ id: '1', sql: 'DROP TABLE users' }] });
    const bad2 = defineServerModule({ ...echo, id: 'bad', migrations: [{ id: '1', sql: 'CREATE TABLE users2 (a)' }] });
    await expect(testApp([bad2])).rejects.toThrow(/fremde Tabelle/);
    void bad;
  });
});

describe('Anmeldung und Konten', () => {
  it('legt beim ersten Start den Admin an und liefert einen Einrichtungslink', async () => {
    t = await testApp([], { config: { adminEmail: 'chef@vogele.test' } });
    const row = t.core.db.prepare('SELECT email, role, password_hash, setup_token_hash FROM users').get() as any;
    expect(row.email).toBe('chef@vogele.test');
    expect(row.role).toBe('admin');
    expect(row.password_hash).toBeNull();
    expect(row.setup_token_hash).toBeTruthy();
  });

  it('richtet ein Passwort über den Link ein und meldet an', async () => {
    t = await testApp();
    t.user('admin@v.test', 'admin');
    const admin = await t.login('admin@v.test');
    const created = await admin.post('/api/admin/users', { email: 'Neu@V.test', name: 'Neue Person' });
    expect(created.status).toBe(200);
    const token = created.json.setupLink.url.split('/einrichten/')[1];
    const anon = t.client();
    expect((await anon.get(`/api/setup/${token}`)).json.email).toBe('neu@v.test');
    expect((await anon.post(`/api/setup/${token}`, { password: 'kurz' })).status).toBe(400);
    const ok = await anon.post(`/api/setup/${token}`, { password: 'ein-gutes-passwort' });
    expect(ok.status).toBe(200);
    // Link ist danach verbraucht
    expect((await anon.get(`/api/setup/${token}`)).status).toBe(404);
    const me = await t.login('neu@v.test', 'ein-gutes-passwort');
    expect((await me.get('/api/me')).json.principal.name).toBe('Neue Person');
  });

  it('weist falsche Passwörter ab und bremst nach mehreren Versuchen', async () => {
    t = await testApp();
    t.user('a@v.test');
    const anon = t.client();
    for (let i = 0; i < 8; i++) expect((await anon.post('/api/login', { email: 'a@v.test', password: 'falsch' })).status).toBe(401);
    expect((await anon.post('/api/login', { email: 'a@v.test', password: PW })).status).toBe(429);
  });

  it('verlangt den Schutz-Header bei schreibenden Anfragen', async () => {
    t = await testApp();
    const res = await t.app.inject({ method: 'POST', url: '/api/login', payload: { email: 'x', password: 'y' } });
    expect(res.statusCode).toBe(403);
  });

  it('erlaubt die Kontoverwaltung nur Admins und schützt den letzten Admin', async () => {
    t = await testApp();
    const adminId = t.user('admin@v.test', 'admin');
    t.user('m@v.test');
    const member = await t.login('m@v.test');
    expect((await member.get('/api/admin/users')).status).toBe(403);
    expect((await member.post('/api/admin/users', { email: 'x@v.test', name: 'X' })).status).toBe(403);
    const admin = await t.login('admin@v.test');
    expect((await admin.patch(`/api/admin/users/${adminId}`, { role: 'member' })).status).toBe(409);
  });

  it('deaktivierte Konten verlieren sofort ihre Sitzung', async () => {
    t = await testApp();
    t.user('admin@v.test', 'admin');
    const mid = t.user('m@v.test');
    const member = await t.login('m@v.test');
    const admin = await t.login('admin@v.test');
    expect((await admin.patch(`/api/admin/users/${mid}`, { active: false })).status).toBe(200);
    expect((await member.get('/api/me')).json.principal).toBeNull();
  });
});

describe('Projekte und Rechte', () => {
  it('zeigt Mitgliedern nur ihre Projekte, Admins alle', async () => {
    t = await testApp([echo]);
    t.user('admin@v.test', 'admin');
    t.user('a@v.test');
    t.user('b@v.test');
    const a = await t.login('a@v.test');
    const b = await t.login('b@v.test');
    const admin = await t.login('admin@v.test');
    const p = await project(a, ['echo']);
    expect((await a.get('/api/projects')).json).toHaveLength(1);
    expect((await b.get('/api/projects')).json).toHaveLength(0);
    expect((await b.get(`/api/projects/${p.id}`)).status).toBe(404);
    expect((await b.get(`/api/p/${p.id}/m/echo/items`)).status).toBe(403);
    expect((await admin.get('/api/projects')).json).toHaveLength(1);
  });

  it('prüft Modul-Freischaltung, Stufen und Eingaben', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, []);
    expect((await a.get(`/api/p/${p.id}/m/echo/items`)).status).toBe(404);
    await a.patch(`/api/projects/${p.id}`, { modules: ['echo'] });
    expect((await a.post(`/api/p/${p.id}/m/echo/items`, { text: '' })).status).toBe(400);
    expect((await a.post(`/api/p/${p.id}/m/echo/items`, { text: 'hallo' })).json.level).toBe('manage');
    expect((await a.get(`/api/p/${p.id}/m/echo/items`)).json).toHaveLength(1);
  });

  it('verhindert, dass ein Modul fremde Tabellen liest', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['echo']);
    expect((await a.get(`/api/p/${p.id}/m/echo/steal`)).status).toBe(500);
  });

  it('löscht Projekte nur als Admin mit Bestätigung, samt Dateien', async () => {
    t = await testApp([echo]);
    t.user('admin@v.test', 'admin');
    const admin = await t.login('admin@v.test');
    const p = await project(admin, ['echo']);
    const up = await admin.upload(`/api/p/${p.id}/m/echo/file`, [{ name: 'a.png', mime: 'image/png', data: Buffer.from('png') }]);
    expect(up.status).toBe(200);
    expect((await admin.del(`/api/projects/${p.id}`)).status).toBe(400);
    expect((await admin.del(`/api/projects/${p.id}?confirm=${p.slug}`)).status).toBe(200);
    expect((await admin.get(up.json.url)).status).toBe(404);
    expect((await admin.get('/api/projects')).json).toHaveLength(0);
  });

  it('macht archivierte Projekte schreibgeschützt', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['echo']);
    await a.patch(`/api/projects/${p.id}`, { archived: true });
    expect((await a.post(`/api/p/${p.id}/m/echo/items`, { text: 'x' })).status).toBe(409);
    expect((await a.get(`/api/p/${p.id}/m/echo/items`)).status).toBe(200);
  });
});

describe('Kundenzugänge', () => {
  it('gibt Kunden genau die vergebenen Stufen, nie mehr als das Modul erlaubt', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['echo']);
    const g = await t.guest(a, p.id, { echo: 'view' });
    expect((await g.c.get(`/api/p/${p.id}/m/echo/items`)).status).toBe(200);
    expect((await g.c.post(`/api/p/${p.id}/m/echo/items`, { text: 'x' })).status).toBe(403);
    expect((await g.c.post(`/api/p/${p.id}/m/echo/admin-only`)).status).toBe(403);
    expect((await g.c.get(`/api/projects/${p.id}/guests`)).status).toBe(403);
    // „edit“ ist im Modul nicht vorgesehen und wird verworfen
    const g2 = await t.guest(a, p.id, { echo: 'edit' });
    expect((await g2.c.get(`/api/p/${p.id}/m/echo/items`)).status).toBe(403);
    const g3 = await t.guest(a, p.id, { echo: 'comment' });
    expect((await g3.c.post(`/api/p/${p.id}/m/echo/items`, { text: 'x' })).json.level).toBe('comment');
  });

  it('sieht keine anderen Projekte', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p1 = await project(a, ['echo'], 'Eins');
    const p2 = await project(a, ['echo'], 'Zwei');
    const g = await t.guest(a, p1.id, { echo: 'view' });
    expect((await g.c.get('/api/projects')).json.map((p: any) => p.id)).toEqual([p1.id]);
    expect((await g.c.get(`/api/p/${p2.id}/m/echo/items`)).status).toBe(403);
    expect((await g.c.get(`/api/projects/${p2.id}`)).status).toBe(404);
  });

  it('verlangt das Passwort und sperrt widerrufene Zugänge sofort', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['echo']);
    const created = await a.post(`/api/projects/${p.id}/guests`, {
      label: 'Mit PW',
      permissions: { echo: 'view' },
      password: 'kunden-passwort'
    });
    const token = created.json.link.split('/g/')[1];
    const anon = t.client();
    expect((await anon.get(`/api/guest/${token}`)).json.needsPassword).toBe(true);
    expect((await anon.post(`/api/guest/${token}`, { password: 'falsch' })).status).toBe(401);
    const g = await t.guest(a, p.id, { echo: 'view' });
    const revoked = await a.patch(`/api/projects/${p.id}/guests/${g.id}`, { revoked: true });
    // Teiländerung darf Rechte und Namen nicht zurücksetzen
    expect(revoked.json.permissions).toEqual({ echo: 'view' });
    expect(revoked.json.name).toBe('Erika Muster');
    expect(revoked.json.revokedAt).toBeTruthy();
    expect((await g.c.get(`/api/p/${p.id}/m/echo/items`)).status).toBe(401);
    expect((await anon.get(`/api/guest/${g.token}`)).status).toBe(404);
  });

  it('macht den alten Link ungültig, wenn ein neuer erzeugt wird', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['echo']);
    const g = await t.guest(a, p.id, { echo: 'view' });
    const renewed = await a.post(`/api/projects/${p.id}/guests/${g.id}/link`);
    expect(renewed.json.link).toContain('/g/');
    expect((await t.client().get(`/api/guest/${g.token}`)).status).toBe(404);
  });

  it('beachtet das Ablaufdatum', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['echo']);
    const r = await a.post(`/api/projects/${p.id}/guests`, { label: 'Alt', permissions: {}, expiresAt: '2020-01-01T00:00:00Z' });
    expect((await t.client().get(`/api/guest/${r.json.link.split('/g/')[1]}`)).status).toBe(404);
  });
});

describe('Dateien, Protokoll, öffentliche Routen', () => {
  it('liefert Dateien nur mit Projektzugriff und prüft den Dateityp', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    t.user('b@v.test');
    const a = await t.login('a@v.test');
    const b = await t.login('b@v.test');
    const p = await project(a, ['echo']);
    expect(
      (await a.upload(`/api/p/${p.id}/m/echo/file`, [{ name: 'x.pdf', mime: 'application/pdf', data: Buffer.from('x') }])).status
    ).toBe(415);
    const up = await a.upload(`/api/p/${p.id}/m/echo/file`, [{ name: '../../böse.png', mime: 'image/png', data: Buffer.from('bild') }]);
    expect(up.json.name).toBe('böse.png');
    expect(up.json.sha256).toHaveLength(64);
    const dl = await a.get(up.json.url);
    expect(dl.status).toBe(200);
    expect(dl.body).toBe('bild');
    expect((await b.get(up.json.url)).status).toBe(404);
    expect((await t.client().get(up.json.url)).status).toBe(404);
  });

  it('schreibt ein Protokoll je Projekt', async () => {
    t = await testApp([echo]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['echo']);
    await t.guest(a, p.id, { echo: 'view' });
    const log = (await a.get(`/api/projects/${p.id}/audit`)).json;
    expect(log.map((e: any) => e.action)).toEqual(expect.arrayContaining(['project.created', 'guest.created', 'guest.enter']));
  });

  it('bedient öffentliche Modul-Routen ohne Anmeldung', async () => {
    t = await testApp([echo]);
    expect((await t.client().get('/api/public/m/echo/hello/welt')).json).toEqual({ hello: 'welt' });
  });

  it('meldet Gesundheit und Version', async () => {
    t = await testApp();
    const r = await t.client().get('/api/health');
    expect(r.json.ok).toBe(true);
    expect(r.headers['x-frame-options']).toBe('SAMEORIGIN');
  });
});

describe('Migrationen', () => {
  it('läuft jede Migration nur einmal und sichert vor neuen Migrationen', async () => {
    t = await testApp([echo]);
    const { dir, config } = t;
    await t.app.close();
    const v2 = defineServerModule({
      ...echo,
      migrations: [...echo.migrations, { id: '002', sql: 'ALTER TABLE m_echo_items ADD COLUMN extra TEXT' }]
    });
    const { buildApp } = await import('../src/app');
    const second = await buildApp(config, [v2]);
    expect(second.core.migrated).toEqual(['echo/002']);
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(`${dir}/backups`).length).toBe(1);
    await second.app.close();
    const third = await buildApp(config, [v2]);
    expect(third.core.migrated).toEqual([]);
    t.app = third.app as any;
  });
});
