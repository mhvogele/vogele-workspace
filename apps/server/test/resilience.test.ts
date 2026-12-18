/**
 * Belastbarkeit: Arbeitsspeicher, Bremsen, Ausfall einzelner Teile.
 * Funde aus dem Last- und Ausfalltest (docs/reviews/last-und-ausfalltest-2026-12-18.md, Skript tests/security/load-probe.mjs).
 *
 */
import { afterEach, describe, expect, it } from 'vitest';
import { defineServerModule } from '@vw/sdk/server';
import { project, testApp } from './helpers';
import { RateLimiter } from '../src/core/security';
import { Presence, PRESENCE_TTL_MS } from '../src/core/presence';

let t: Awaited<ReturnType<typeof testApp>>;
afterEach(async () => t?.cleanup());

const size = (x: object, field: string) => ((x as any)[field] as Map<string, unknown>).size;
const user = (id: string) => ({ kind: 'user', id, name: id, email: `${id}@x`, role: 'member' }) as const;

describe('Bremsen halten den Speicher klein (L-01, L-02)', () => {
  it('Bremse funktioniert weiterhin: nach max Fehlversuchen gesperrt, nach Ablauf wieder frei', () => {
    const l = new RateLimiter(3, 1000);
    for (let i = 0; i < 3; i++) l.fail('k', i);
    expect(l.blocked('k', 10)).toBe(true);
    expect(l.blocked('k', 1100)).toBe(false);
  });

  it('L-01: blocked() für einen unbekannten Schlüssel legt keinen Eintrag an', () => {
    const l = new RateLimiter(3, 1000);
    for (let i = 0; i < 1000; i++) l.blocked(`ip|nutzer${i}@x.de`, 0);
    expect(size(l, 'hits')).toBe(0);
  });

  it('L-01: abgelaufene Schlüssel werden aufgeräumt, auch wenn sie nie wieder abgefragt werden', () => {
    const l = new RateLimiter(3, 1000);
    for (let i = 0; i < 1000; i++) l.fail(`ip|nutzer${i}@x.de`, 0);
    l.fail('neu', 5000);
    l.blocked('neu', 5000);
    expect(size(l, 'hits')).toBeLessThanOrEqual(1);
  });

  it('L-01: Anmeldung mit überlanger E-Mail wird abgelehnt, ohne sie zu speichern', async () => {
    t = await testApp();
    const c = t.client();
    const r = await c.post('/api/login', { email: `${'x'.repeat(100_000)}@a.de`, password: 'x' });
    expect(r.status).toBe(400);
  });

  it('L-01: Anmeldung mit normaler E-Mail funktioniert weiter', async () => {
    t = await testApp();
    t.user('a@vogele.io', 'admin');
    await expect(t.login('a@vogele.io')).resolves.toBeTruthy();
  });
});

describe('Anwesenheit hält den Speicher klein (L-03)', () => {
  it('verlassene Datensätze werden aufgeräumt, auch wenn niemand sie wieder öffnet', () => {
    const pr = new Presence();
    for (let i = 0; i < 1000; i++) pr.beat('p', `notes:note:n${i}`, user('a'), false, 0);
    pr.beat('p', 'notes:note:neu', user('b'), false, PRESENCE_TTL_MS + 1);
    const byProject = (pr as any).map.get('p') as Map<string, unknown>;
    expect(byProject.size).toBeLessThanOrEqual(1);
  });

  it('wer noch da ist, bleibt sichtbar', () => {
    const pr = new Presence();
    pr.beat('p', 'notes:note:1', user('a'), true, 0);
    const seen = pr.beat('p', 'notes:note:1', user('b'), false, PRESENCE_TTL_MS - 1);
    expect(seen.map((v) => v.name)).toEqual(['a']);
  });
});

/** Modul, dessen Wartung abstürzt, und eines, das danach noch laufen muss */
let ran: string[] = [];
const broken = defineServerModule({
  id: 'kaputt',
  name: 'Kaputt',
  version: '1.0.0',
  description: 'Test',
  icon: 'x',
  guestLevels: ['view'],
  migrations: [{ id: '001', sql: 'CREATE TABLE m_kaputt_x (id TEXT PRIMARY KEY)' }],
  maintenance() {
    ran.push('kaputt');
    throw new Error('Absturz in der Wartung');
  },
  routes(r) {
    r.get('/boom', { level: 'view' }, () => {
      throw new Error('Absturz im Handler');
    });
  }
});
const healthy = defineServerModule({
  id: 'gesund',
  name: 'Gesund',
  version: '1.0.0',
  description: 'Test',
  icon: 'x',
  guestLevels: ['view'],
  migrations: [{ id: '001', sql: 'CREATE TABLE m_gesund_x (id TEXT PRIMARY KEY)' }],
  maintenance() {
    ran.push('gesund');
  },
  routes(r) {
    r.get('/ping', { level: 'view' }, () => ({ ok: true }));
  }
});

describe('Ein Fehler legt nicht alles lahm (SPOF im Prozess)', () => {
  it('Absturz in der Wartung eines Moduls hält die Wartung der anderen nicht auf', async () => {
    ran = [];
    t = await testApp([broken, healthy]);
    await t.core.maintenance();
    expect(ran).toEqual(['kaputt', 'gesund']);
  });

  it('Absturz in einem Modul-Handler: 500 für diese Anfrage, andere Module und der Kern laufen weiter', async () => {
    t = await testApp([broken, healthy]);
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['kaputt', 'gesund']);
    for (let i = 0; i < 20; i++) expect((await a.get(`/api/p/${p.id}/m/kaputt/boom`)).status).toBe(500);
    expect((await a.get(`/api/p/${p.id}/m/gesund/ping`)).json).toEqual({ ok: true });
    expect((await a.get('/api/health')).status).toBe(200);
  });

  it('Gesundheitsprüfung antwortet ohne Anmeldung und ohne interne Daten', async () => {
    t = await testApp();
    const r = await t.client().get('/api/health');
    expect(r.status).toBe(200);
    expect(r.body).not.toMatch(/dataDir|secret|sqlite|\/data/i);
  });
});

describe('Uploads und Exporte belasten den Speicher nur begrenzt (L-04, L-05)', () => {
  const setup = async (maxUploadMb = 1) => {
    const website = (await import('../../../modules/website/src/server')).default;
    t = await testApp([website], { config: { maxUploadMb } });
    t.user('a@vogele.io', 'admin');
    const a = await t.login('a@vogele.io');
    const p = await project(a, ['website']);
    const base = `/api/p/${p.id}/m/website`;
    const page = (await a.get(`${base}/site`)).json.pages[0];
    await a.post(`${base}/ops`, { ops: [{ op: 'block.add', pageId: page.id, index: 0, label: 'Hero' }] });
    const block = (await a.get(`${base}/site`)).json.blocks[0];
    return { a, p, base, block };
  };
  const png = (bytes: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes)]);

  it('falscher Dateityp wird vor dem Einlesen abgelehnt, zu große Datei mit 413, zu viele Dateien mit 413', async () => {
    const { a, base, block } = await setup(1);
    const wrong = await a.upload(`${base}/blocks/${block.id}/files`, [
      { name: 'x.exe', mime: 'application/x-msdownload', data: Buffer.alloc(10) }
    ]);
    expect(wrong.status).toBe(415);
    const big = await a.upload(`${base}/blocks/${block.id}/files`, [{ name: 'gross.png', mime: 'image/png', data: png(2 * 1024 * 1024) }]);
    expect(big.status).toBe(413);
    expect(big.json.error).toMatch(/zu groß/);
    const many = await a.upload(
      `${base}/blocks/${block.id}/files`,
      Array.from({ length: 11 }, (_, i) => ({ name: `b${i}.png`, mime: 'image/png', data: png(10) }))
    );
    expect(many.status).toBe(413);
    expect(many.json.error).toMatch(/Zu viele Dateien/);
    const ok = await a.upload(`${base}/blocks/${block.id}/files`, [{ name: 'klein.png', mime: 'image/png', data: png(100) }]);
    expect(ok.status).toBe(200);
  });

  it('gleiche Exporte werden wiederverwendet, viele Exporte in kurzer Zeit gebremst', async () => {
    const { a, base, block } = await setup();
    const first = await a.get(`${base}/export?format=md`);
    expect(first.status).toBe(200);
    expect(first.body).toContain('Hero');
    await a.put(`${base}/blocks/${block.id}/text`, { html: '<p>Neuer Text</p>' });
    const changed = await a.get(`${base}/export?format=md`);
    expect(changed.body).toContain('Neuer Text'); // neuer Stand, nicht der gespeicherte alte
    let last = 200;
    for (let i = 0; i < 25 && last === 200; i++) last = (await a.get(`${base}/export?format=doc`)).status;
    expect(last).toBe(429);
  });

  it('Anwesenheit: eine Person belegt höchstens 20 Datensätze', () => {
    const pr = new Presence();
    for (let i = 0; i < 30_000; i++) pr.beat('p', `notes:note:n${i}`, user('kunde'), false, 1000);
    expect(pr.size).toBeLessThanOrEqual(20);
  });

  it('Bremse merkt sich höchstens maxKeys Schlüssel', () => {
    const l = new RateLimiter(3, 60_000, 500);
    for (let i = 0; i < 20_000; i++) l.fail(`ip|token${i}`, 1000);
    expect(l.size).toBeLessThanOrEqual(500);
  });
});
