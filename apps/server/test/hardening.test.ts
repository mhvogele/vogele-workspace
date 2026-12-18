/**
 * Konten, Sitzungen, Sicherheitsköpfe, Dateien und Betrieb
 * (Testfälle K-02/03/08–11, Y-02–04, D-03–05, B-02–04 und Funde aus dem Angriffstest).
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defineServerModule } from '@vw/sdk/server';
import { project, testApp, PW, cookieOf } from './helpers';
import { loadConfig } from '../src/config';
import { isPrivateAddress } from '../src/app';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());

/** Testmodul mit Upload und absichtlichem Absturz */
const probe = defineServerModule({
  id: 'probe',
  name: 'Probe',
  version: '1.0.0',
  description: 'Test',
  icon: 'x',
  guestLevels: ['view'],
  migrations: [{ id: '001', sql: 'CREATE TABLE m_probe_x (id TEXT PRIMARY KEY)' }],
  routes(r, ctx) {
    r.upload('/file', { level: 'manage' }, (req, files) =>
      ctx.files.save({
        projectId: req.projectId,
        name: files[0].name,
        mime: files[0].mime,
        data: files[0].data,
        createdBy: req.principal.id
      })
    );
    r.get('/boom', { level: 'view' }, () => {
      throw new Error('SELECT secret FROM users -- interner Absturz');
    });
    r.get('/sql', { level: 'view' }, (req) => ctx.db.all('SELECT * FROM m_probe_x WHERE id = ?', String(req.query.id ?? '')));
  }
});

const setupToken = async (admin: Awaited<ReturnType<typeof t.login>>, email: string) =>
  (await admin.post('/api/admin/users', { email, name: 'Neu' })).json.setupLink.url.split('/einrichten/')[1] as string;

describe('Konten und Sitzungen', () => {
  it('K-02/K-03: Einrichtungslink gilt nur einmal, Passwort braucht 10 Zeichen', async () => {
    t = await testApp();
    t.user('admin@v.test', 'admin');
    const admin = await t.login('admin@v.test');
    const token = await setupToken(admin, 'neu@v.test');
    const anon = t.client();
    const short = await anon.post(`/api/setup/${token}`, { password: 'kurz-9-zz' });
    expect(short.status).toBe(400);
    expect(short.json.error).toBe('Das Passwort braucht mindestens 10 Zeichen.');
    expect((await anon.post(`/api/setup/${token}`, { password: 'lang-genug-123' })).status).toBe(200);
    expect((await anon.post(`/api/setup/${token}`, { password: 'nochmal-anders-1' })).status).toBe(404);
    expect((await anon.get(`/api/setup/${token}`)).status).toBe(404);
  });

  it('K-08: Passwort ändern beendet alle anderen Sitzungen, die eigene bleibt', async () => {
    t = await testApp();
    t.user('a@v.test');
    const laptop = await t.login('a@v.test');
    const handy = await t.login('a@v.test');
    expect((await laptop.post('/api/me/password', { current: PW, next: 'neues-passwort-42' })).status).toBe(200);
    expect((await laptop.get('/api/me')).json.principal).toBeTruthy();
    expect((await handy.get('/api/projects')).status).toBe(401);
  });

  it('K-09: nach dem Abmelden ist ein kopiertes Cookie wertlos', async () => {
    t = await testApp();
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const copy = t.client(a.cookie);
    await a.post('/api/logout');
    expect((await copy.get('/api/projects')).status).toBe(401);
  });

  it('K-10: abgelaufene Sitzungen gelten nicht und werden bei der Wartung gelöscht', async () => {
    t = await testApp();
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    t.core.db.prepare('UPDATE sessions SET expires_at = ?').run('2000-01-01T00:00:00.000Z');
    expect((await a.get('/api/projects')).status).toBe(401);
    await t.core.maintenance();
    expect(t.core.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('K-11: unbekannte E-Mail und falsches Passwort sehen gleich aus und dauern ähnlich lange', async () => {
    t = await testApp();
    t.user('a@v.test');
    const anon = t.client();
    const time = async (email: string) => {
      const s = performance.now();
      const r = await anon.post('/api/login', { email, password: 'falsch-falsch-1' });
      return { r, ms: performance.now() - s };
    };
    await time('warmup@v.test');
    const known = await time('a@v.test');
    const unknown = await time('gibtsnicht@v.test');
    expect(unknown.r.status).toBe(known.r.status);
    expect(unknown.r.json).toEqual(known.r.json);
    // Ohne Vergleichs-Hash wäre die unbekannte Adresse um ein Vielfaches schneller
    expect(unknown.ms).toBeGreaterThan(known.ms * 0.4);
  });

  it('Angriff: viele E-Mails von einer IP durchprobieren wird gebremst', async () => {
    t = await testApp();
    const anon = t.client();
    const codes: number[] = [];
    for (let i = 0; i < 45; i++) codes.push((await anon.post('/api/login', { email: `x${i}@v.test`, password: 'falsch-falsch-1' })).status);
    expect(codes[0]).toBe(401);
    expect(codes.at(-1)).toBe(429);
  });

  it('Angriff: gefälschtes X-Forwarded-For umgeht die Bremse nicht', async () => {
    t = await testApp();
    t.user('a@v.test');
    const anon = t.client();
    const codes: number[] = [];
    // Der Angreifer setzt vorn eine wechselnde IP; der Proxy hängt die echte hinten an.
    for (let i = 0; i < 10; i++) {
      codes.push(
        (
          await anon.raw(
            'POST',
            '/api/login',
            { email: 'a@v.test', password: 'falsch-falsch-1' },
            { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` }
          )
        ).status
      );
    }
    expect(codes.at(-1)).toBe(429);
  });
});

describe('Sicherheitsköpfe und Fehler', () => {
  it('Angriff: X-Forwarded-For zählt nur von Proxys im eigenen Netz', () => {
    for (const ok of ['127.0.0.1', '::1', '::ffff:10.1.2.3', '192.168.0.5', '172.20.1.1', 'fd00::1'])
      expect(isPrivateAddress(ok), ok).toBe(true);
    for (const no of ['203.0.113.7', '8.8.8.8', '172.32.0.1', '2001:db8::1', '::ffff:1.2.3.4'])
      expect(isPrivateAddress(no), no).toBe(false);
  });

  it('Y-04: Fastify-Fehler (kaputtes JSON, zu viele Dateien) kommen deutsch und ohne Interna', async () => {
    t = await testApp([probe]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const bad = await t.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { 'x-vw': '1', cookie: a.cookie, 'content-type': 'application/json' },
      payload: '{"name":'
    });
    expect(bad.json()).toEqual({ error: 'Ungültige Anfrage.', code: 'bad_request' });
    const p = await project(a, ['probe']);
    const many = Array.from({ length: 25 }, (_, i) => ({ name: `x${i}.png`, mime: 'image/png', data: Buffer.from('x') }));
    const r = await a.upload(`/api/p/${p.id}/m/probe/file`, many);
    expect(r.status).toBe(413);
    expect(r.json.error).toBe('Zu viele Dateien auf einmal (höchstens 10).');
  });

  it('Y-02: Rahmen, Referrer, CSP und HSTS bei HTTPS', async () => {
    t = await testApp([], { config: { secureCookies: true } });
    const r = await t.client().get('/api/health');
    expect(r.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(r.headers['referrer-policy']).toBe('same-origin');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['strict-transport-security']).toContain('max-age=');
    const csp = String(r.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("object-src 'none'");
  });

  it('Y-03: Sitzungs-Cookie ist httpOnly, SameSite=Lax und bei HTTPS Secure', async () => {
    t = await testApp([], { config: { secureCookies: true } });
    t.user('a@v.test');
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { 'x-vw': '1' },
      payload: { email: 'a@v.test', password: PW }
    });
    const c = String(res.headers['set-cookie']);
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Lax/i);
    expect(c).toMatch(/Secure/i);
  });

  it('Y-04/Y-05: Fehler sind deutsch, ohne Stacktrace oder SQL; kaputte Eingaben geben 400', async () => {
    t = await testApp([probe]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['probe']);
    const boom = await a.get(`/api/p/${p.id}/m/probe/boom`);
    expect(boom.status).toBe(500);
    expect(boom.json.error).toBe('Interner Fehler. Bitte später noch einmal versuchen.');
    expect(boom.body).not.toMatch(/SELECT|users|at |\.ts/);
    const broken = await t.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { 'x-vw': '1', cookie: a.cookie, 'content-type': 'application/json' },
      payload: '{"name": '
    });
    expect(broken.statusCode).toBe(400);
    expect(broken.body).not.toMatch(/at |\.ts|Unexpected/);
    expect((await a.post('/api/projects', { name: 'x'.repeat(5000) })).status).toBe(400);
    expect((await a.post('/api/projects', { name: ['array'] })).status).toBe(400);
  });

  it('Angriff: SQL-Einschleusung über Parameter wirkt nicht', async () => {
    t = await testApp([probe]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['probe']);
    const r = await a.get(`/api/p/${p.id}/m/probe/sql?id=${encodeURIComponent("' OR 1=1; DROP TABLE users; --")}`);
    expect(r.status).toBe(200);
    expect(r.json).toEqual([]);
    expect(t.core.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
    const login = await t.client().post('/api/login', { email: "a@v.test' --", password: 'x' });
    expect(login.status).toBe(401);
  });
});

describe('Dateien', () => {
  it('D-03: Dateinamen mit Pfadanteilen und Steuerzeichen werden entschärft', async () => {
    t = await testApp([probe]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['probe']);
    const up = await a.upload(`/api/p/${p.id}/m/probe/file`, [
      { name: '..\\..\\x"\r\nSet-Cookie: y=1.png', mime: 'image/png', data: Buffer.from('x') }
    ]);
    expect(up.status).toBe(200);
    expect(up.json.name).not.toMatch(/[\\/\r\n"]/);
    const dl = await a.get(up.json.url);
    expect(dl.headers['set-cookie']).toBeUndefined();
    // Gespeichert wird nur unter der zufälligen Kennung im Projektordner
    const files = readdirSync(path.join(t.dir, 'files', p.id));
    expect(files).toEqual([up.json.id]);
  });

  it('D-02: HTML und SVG werden nur als Download ausgeliefert', async () => {
    t = await testApp([probe]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['probe']);
    // Unbekannte Typen gelten als riskant: nur Bilder, PDF und reiner Text werden inline gezeigt.
    for (const [name, mime] of [
      ['x.svg', 'image/svg+xml'],
      ['x.html', 'text/html'],
      ['x.xml', 'application/xml'],
      ['x.xhtml', 'application/xhtml+xml'],
      ['x.bin', 'application/octet-stream']
    ]) {
      const up = await a.upload(`/api/p/${p.id}/m/probe/file`, [{ name, mime, data: Buffer.from('<svg onload=alert(1)>') }]);
      const dl = await a.get(up.json.url);
      expect(String(dl.headers['content-disposition'])).toMatch(/^attachment/);
      expect(dl.headers['x-content-type-options']).toBe('nosniff');
      expect(String(dl.headers['content-security-policy'])).toContain('sandbox');
    }
    const png = await a.upload(`/api/p/${p.id}/m/probe/file`, [{ name: 'x.png', mime: 'image/png', data: Buffer.from('x') }]);
    expect(String((await a.get(png.json.url)).headers['content-disposition'])).toMatch(/^inline/);
  });

  it('D-04: zu große Dateien werden abgelehnt, nichts bleibt liegen', async () => {
    t = await testApp([probe], { config: { maxUploadMb: 1 } });
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['probe']);
    const r = await a.upload(`/api/p/${p.id}/m/probe/file`, [
      { name: 'gross.png', mime: 'image/png', data: Buffer.alloc(1.5 * 1024 * 1024) }
    ]);
    expect(r.status).toBe(413);
    expect(r.json.error).toMatch(/zu groß/);
    expect(existsSync(path.join(t.dir, 'files', p.id))).toBe(false);
    expect(t.core.db.prepare('SELECT COUNT(*) AS n FROM files').get()).toEqual({ n: 0 });
  });

  it('D-05: Datenordner ist über das Web nicht erreichbar', async () => {
    t = await testApp();
    const anon = t.client();
    for (const u of [
      '/workspace.sqlite',
      '/data/workspace.sqlite',
      '/files',
      '/backups',
      '/../workspace.sqlite',
      '/api/../workspace.sqlite',
      '/%2e%2e/workspace.sqlite'
    ]) {
      const r = await anon.get(u);
      expect(r.status, u).toBe(404);
      expect(r.body).not.toContain('SQLite format');
    }
  });
});

describe('Betrieb', () => {
  it('B-02: geänderte, schon ausgelieferte Migration bricht den Start mit Meldung ab', async () => {
    t = await testApp([probe]);
    const { config } = t;
    await t.app.close();
    const changed = defineServerModule({
      ...probe,
      migrations: [{ id: '001', sql: 'CREATE TABLE m_probe_x (id TEXT PRIMARY KEY, extra TEXT)' }]
    });
    const { buildApp } = await import('../src/app');
    await expect(buildApp(config, [changed])).rejects.toThrow(/probe\/001 wurde nach dem Ausliefern geändert/);
    const same = await buildApp(config, [probe]);
    t.app = same.app as any;
  });

  it('B-03/B-04: Neustart ohne Migration behält Daten und Sitzungen, legt kein Backup an', async () => {
    t = await testApp([probe]);
    t.user('a@v.test');
    const a = await t.login('a@v.test');
    const p = await project(a, ['probe']);
    const { config, dir } = t;
    await t.app.close();
    const { buildApp } = await import('../src/app');
    const again = await buildApp(config, [probe]);
    t.app = again.app as any;
    expect(again.core.migrated).toEqual([]);
    expect(existsSync(path.join(dir, 'backups'))).toBe(false);
    const r = await again.app.inject({ method: 'GET', url: `/api/projects/${p.id}`, headers: { cookie: a.cookie } });
    expect(r.statusCode).toBe(200);
  });

  it('Betrieb mit HTTPS verweigert den Entwicklungs-Schlüssel', () => {
    expect(() => loadConfig({ PUBLIC_URL: 'https://ws.vogele.io' } as any)).toThrow(/APP_SECRET fehlt/);
    expect(() => loadConfig({ PUBLIC_URL: 'https://ws.vogele.io', APP_SECRET: 'z'.repeat(40) } as any)).not.toThrow();
  });
});

void cookieOf;
