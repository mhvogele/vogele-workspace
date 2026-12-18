/**
 * Belastbarkeit: Arbeitsspeicher, Bremsen, Ausfall einzelner Teile.
 * Funde aus dem Last- und Ausfalltest (docs/reviews/last-und-ausfalltest-2026-12-18.md, Skript tests/security/load-probe.mjs).
 *
 * Mit `it.fails` markierte Tests beschreiben das GEWÜNSCHTE Verhalten und schlagen heute noch fehl
 * (bekannter Fund). Sobald der Fund behoben ist, wird der Test rot: dann `it.fails` durch `it` ersetzen.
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

  it.fails('L-01: blocked() für einen unbekannten Schlüssel legt keinen Eintrag an', () => {
    const l = new RateLimiter(3, 1000);
    for (let i = 0; i < 1000; i++) l.blocked(`ip|nutzer${i}@x.de`, 0);
    expect(size(l, 'hits')).toBe(0);
  });

  it.fails('L-01: abgelaufene Schlüssel werden aufgeräumt, auch wenn sie nie wieder abgefragt werden', () => {
    const l = new RateLimiter(3, 1000);
    for (let i = 0; i < 1000; i++) l.fail(`ip|nutzer${i}@x.de`, 0);
    l.fail('neu', 5000);
    l.blocked('neu', 5000);
    expect(size(l, 'hits')).toBeLessThanOrEqual(1);
  });

  it.fails('L-01: Anmeldung mit überlanger E-Mail wird abgelehnt, ohne sie zu speichern', async () => {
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
  it.fails('verlassene Datensätze werden aufgeräumt, auch wenn niemand sie wieder öffnet', () => {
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
  id: 'kaputt', name: 'Kaputt', version: '1.0.0', description: 'Test', icon: 'x', guestLevels: ['view'],
  migrations: [{ id: '001', sql: 'CREATE TABLE m_kaputt_x (id TEXT PRIMARY KEY)' }],
  maintenance() { ran.push('kaputt'); throw new Error('Absturz in der Wartung'); },
  routes(r) { r.get('/boom', { level: 'view' }, () => { throw new Error('Absturz im Handler'); }); }
});
const healthy = defineServerModule({
  id: 'gesund', name: 'Gesund', version: '1.0.0', description: 'Test', icon: 'x', guestLevels: ['view'],
  migrations: [{ id: '001', sql: 'CREATE TABLE m_gesund_x (id TEXT PRIMARY KEY)' }],
  maintenance() { ran.push('gesund'); },
  routes(r) { r.get('/ping', { level: 'view' }, () => ({ ok: true })); }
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
