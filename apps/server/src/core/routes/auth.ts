/**
 * Anmeldung: VOGELE-Konten (E-Mail + Passwort), Einrichtungslinks, Kundenzugänge per Link.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '@vw/sdk/server';
import type { Core } from '../core';
import { get, run } from '../../db';
import { guestUsable, SESSION_COOKIE, type GuestRow, type UserRow } from '../auth';
import { hashPassword, hashToken, passwordProblem, RateLimiter, verifyPassword } from '../security';
import { clearSessionCookie, clientIp, parse, requireUser, setSessionCookie, userAgent } from '../http';
import { publicUser } from './users';
import { CLIENT_COOKIE, clearClientCookie, publicClient, setClientCookie, type ClientRow } from '../portal';

/** Anmelden, Abmelden, Sitzung abfragen, Passwort ändern. */
export function authRoutes(app: FastifyInstance, core: Core) {
  const limiter = new RateLimiter(8, 15 * 60_000);
  /** Zusätzlich je IP über alle Konten hinweg (gegen das Durchprobieren vieler E-Mails) */
  const ipLimiter = new RateLimiter(40, 15 * 60_000);

  /** Wer bin ich? Für die Oberfläche beim Start. */
  app.get('/api/me', async (req) => {
    const p = req.principal;
    return {
      principal: p,
      /** Angemeldet im Kundenportal? (eigene Sitzung, unabhängig vom geöffneten Projekt) */
      client: (() => {
        const c = core.clients.fromToken(req.cookies?.[CLIENT_COOKIE]);
        return c ? publicClient(c) : null;
      })(),
      version: core.config.version,
      aiAvailable: core.ai.globalEnabled()
    };
  });

  app.post('/api/login', async (req, reply) => {
    const body = parse(
      z.object({
        email: z.string().trim().toLowerCase().max(254, 'E-Mail oder Passwort stimmt nicht.'),
        password: z.string().max(500, 'E-Mail oder Passwort stimmt nicht.')
      }),
      req.body
    );
    const key = `${clientIp(req)}|${body.email}`;
    if (limiter.blocked(key) || ipLimiter.blocked(clientIp(req)))
      throw new HttpError(429, 'Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.', 'rate');
    const u = get<UserRow>(core.db, 'SELECT * FROM users WHERE email = ?', body.email);
    // Passwort immer prüfen (bei unbekannten Konten gegen einen Vergleichs-Hash), damit die Antwortzeit nichts verrät
    // Kein VOGELE-Konto? Dann ist es vielleicht ein Kundenkonto (Kundenportal).
    const c = u ? undefined : get<ClientRow>(core.db, 'SELECT * FROM clients WHERE email = ?', body.email);
    const ok = verifyPassword(body.password, u ? u.password_hash : c?.password_hash);
    if (!u && c && c.active && ok) {
      limiter.reset(key);
      run(core.db, 'UPDATE clients SET last_login_at = ? WHERE id = ?', new Date().toISOString(), c.id);
      const old = req.cookies?.[SESSION_COOKIE];
      if (old) core.auth.destroySession(old);
      clearSessionCookie(core, reply);
      setClientCookie(reply, core.config.secureCookies, core.clients.createSession(c.id, clientIp(req), userAgent(req)));
      core.audit.write({ projectId: null, principal: null, action: 'portal.login', detail: { email: c.email }, ip: clientIp(req) });
      return { ok: true, portal: true };
    }
    if (!u || !u.active || !ok) {
      limiter.fail(key);
      ipLimiter.fail(clientIp(req));
      throw new HttpError(401, 'E-Mail oder Passwort stimmt nicht.', 'login_failed');
    }
    limiter.reset(key);
    run(core.db, 'UPDATE users SET last_login_at = ? WHERE id = ?', new Date().toISOString(), u.id);
    setSessionCookie(core, reply, core.auth.createSession('user', u.id, clientIp(req), userAgent(req)));
    core.audit.write({
      projectId: null,
      principal: { kind: 'user', id: u.id, name: u.name, email: u.email, role: u.role },
      action: 'login',
      ip: clientIp(req)
    });
    return { ok: true };
  });

  app.post('/api/logout', async (req, reply) => {
    const t = req.cookies?.[SESSION_COOKIE];
    if (t) core.auth.destroySession(t);
    clearSessionCookie(core, reply);
    // Abmelden heißt auch: aus dem Kundenportal abmelden
    const ct = req.cookies?.[CLIENT_COOKIE];
    if (ct) core.clients.destroySession(ct);
    clearClientCookie(reply, core.config.secureCookies);
    return { ok: true };
  });

  /** Einrichtungslink prüfen (neues Konto oder Passwort vergessen) */
  app.get('/api/setup/:token', async (req) => {
    const u = setupUser(core, (req.params as any).token);
    return { email: u.email, name: u.name };
  });

  app.post('/api/setup/:token', async (req, reply) => {
    const u = setupUser(core, (req.params as any).token);
    const body = parse(z.object({ password: z.string(), name: z.string().trim().min(1).max(120).optional() }), req.body);
    const problem = passwordProblem(body.password);
    if (problem) throw new HttpError(400, problem);
    run(
      core.db,
      'UPDATE users SET password_hash = ?, name = COALESCE(?, name), setup_token_hash = NULL, setup_expires_at = NULL WHERE id = ?',
      hashPassword(body.password),
      body.name ?? null,
      u.id
    );
    core.auth.destroyAllFor('user', u.id);
    setSessionCookie(core, reply, core.auth.createSession('user', u.id, clientIp(req), userAgent(req)));
    core.audit.write({
      projectId: null,
      principal: { kind: 'user', id: u.id, name: u.name, email: u.email, role: u.role },
      action: 'password.set'
    });
    return { ok: true };
  });

  app.post('/api/me/password', async (req) => {
    const me = requireUser(req);
    const body = parse(z.object({ current: z.string(), next: z.string() }), req.body);
    const u = get<UserRow>(core.db, 'SELECT * FROM users WHERE id = ?', me.id)!;
    if (!verifyPassword(body.current, u.password_hash)) throw new HttpError(400, 'Das aktuelle Passwort stimmt nicht.');
    const problem = passwordProblem(body.next);
    if (problem) throw new HttpError(400, problem);
    run(core.db, 'UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(body.next), me.id);
    // Alle anderen Anmeldungen beenden (z. B. falls das alte Passwort bekannt war)
    core.auth.destroyAllFor('user', me.id, req.cookies?.[SESSION_COOKIE]);
    core.audit.write({ projectId: null, principal: me, action: 'password.changed' });
    return { ok: true };
  });

  app.patch('/api/me', async (req) => {
    const me = requireUser(req);
    const body = parse(z.object({ name: z.string().trim().min(1).max(120) }), req.body);
    run(core.db, 'UPDATE users SET name = ? WHERE id = ?', body.name, me.id);
    return publicUser(get<UserRow>(core.db, 'SELECT * FROM users WHERE id = ?', me.id)!);
  });

  // ---- Kundenzugang über Link -------------------------------------------------

  app.get('/api/guest/:token', async (req) => {
    const g = guestByToken(core, (req.params as any).token);
    const p = get<{ name: string; client: string; color: string }>(
      core.db,
      'SELECT name, client, color FROM projects WHERE id = ?',
      g.project_id
    )!;
    return { label: g.label, name: g.name, needsPassword: !!g.password_hash, project: p };
  });

  app.post('/api/guest/:token', async (req, reply) => {
    const token = (req.params as any).token;
    const key = `${clientIp(req)}|guest|${hashToken(token).slice(0, 16)}`;
    if (limiter.blocked(key)) throw new HttpError(429, 'Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.', 'rate');
    const g = guestByToken(core, token);
    const body = parse(z.object({ password: z.string().max(500).optional(), name: z.string().trim().max(120).optional() }), req.body ?? {});
    if (g.password_hash && !verifyPassword(body.password ?? '', g.password_hash)) {
      limiter.fail(key);
      throw new HttpError(401, 'Das Passwort stimmt nicht.', 'login_failed');
    }
    limiter.reset(key);
    // Ohne hinterlegten Namen fragt die Oberfläche einmal danach (wichtig für Freigaben)
    if (!g.name && body.name) run(core.db, 'UPDATE guests SET name = ? WHERE id = ?', body.name, g.id);
    run(core.db, 'UPDATE guests SET last_used_at = ? WHERE id = ?', new Date().toISOString(), g.id);
    setSessionCookie(core, reply, core.auth.createSession('guest', g.id, clientIp(req), userAgent(req)));
    core.audit.write({
      projectId: g.project_id,
      principal: null,
      action: 'guest.enter',
      detail: { guest: g.label, name: body.name || g.name },
      ip: clientIp(req)
    });
    const p = get<{ slug: string }>(core.db, 'SELECT slug FROM projects WHERE id = ?', g.project_id)!;
    return { ok: true, slug: p.slug };
  });
}

function setupUser(core: Core, token: string): UserRow {
  const u = get<UserRow>(core.db, 'SELECT * FROM users WHERE setup_token_hash = ?', hashToken(String(token)));
  if (!u || !u.active || !u.setup_expires_at || new Date(u.setup_expires_at) < new Date()) {
    throw new HttpError(404, 'Dieser Link ist ungültig oder abgelaufen. Bitte einen neuen anfordern.', 'link_invalid');
  }
  return u;
}

function guestByToken(core: Core, token: string): GuestRow {
  const g = get<GuestRow>(core.db, 'SELECT * FROM guests WHERE token_hash = ?', hashToken(String(token)));
  if (!g || !guestUsable(g)) throw new HttpError(404, 'Dieser Zugang ist ungültig oder abgelaufen.', 'link_invalid');
  const p = get<{ archived: number }>(core.db, 'SELECT archived FROM projects WHERE id = ?', g.project_id);
  if (!p) throw new HttpError(404, 'Dieser Zugang ist ungültig oder abgelaufen.', 'link_invalid');
  return g;
}
