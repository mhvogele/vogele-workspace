/**
 * Kundenportal: Übersicht aller Projekte eines Kundenkontos mit „Neu seit dem letzten Besuch“,
 * Wechsel in ein Projekt, Einrichtung und Passwort.
 * Die Anmeldung selbst läuft über `/api/login` (gleiches Formular wie für VOGELE).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError } from '@vw/sdk/server';
import type { PortalProject } from '@vw/sdk/shared';
import type { Core } from '../core';
import { all, run } from '../../db';
import { CLIENT_COOKIE, clearClientCookie, guestPrincipal, publicClient, setClientCookie, type ClientRow } from '../portal';
import { hashPassword, passwordProblem, RateLimiter, verifyPassword } from '../security';
import { clientIp, parse, setSessionCookie, userAgent } from '../http';

/** Kundenportal: Übersicht, Projekt öffnen, Konto, Passwort, Einrichtung und „Passwort vergessen“. */
export function portalRoutes(app: FastifyInstance, core: Core) {
  const secure = core.config.secureCookies;
  /** So lange gilt ein Link aus „Passwort vergessen“ */
  const RESET_HOURS = 2;
  const forgotLimiter = new RateLimiter(5, 60 * 60_000);
  const pwLimiter = new RateLimiter(8, 15 * 60_000);

  const requireClient = (req: FastifyRequest): ClientRow => {
    const c = core.clients.fromToken(req.cookies?.[CLIENT_COOKIE]);
    if (!c) throw new HttpError(401, 'Bitte im Kundenportal anmelden.', 'unauthenticated');
    return c;
  };

  const projects = (c: ClientRow): PortalProject[] =>
    core.clients.guests(c.id).map((g) => {
      const principal = guestPrincipal(g);
      const since = core.clients.lastVisit(c.id, g.project_id);
      const enabled = all<{ module_id: string }>(core.db, 'SELECT module_id FROM project_modules WHERE project_id = ?', g.project_id).map(
        (r) => r.module_id
      );
      const items: PortalProject['items'] = [];
      for (const id of enabled) {
        const m = core.modules.get(id);
        if (!m?.def.portalSummary) continue;
        if (core.auth.level(principal, g.project_id, id, m.def.guestLevels) === 'none') continue;
        try {
          for (const it of m.def.portalSummary({ projectId: g.project_id, principal, since }, m.ctx)) {
            if (it.count > 0) items.push({ moduleId: id, moduleName: m.def.name, label: it.label, count: it.count, path: it.path });
          }
        } catch (e) {
          core.log(`Portal-Übersicht von ${id} fehlgeschlagen`, { error: String(e) });
        }
      }
      return { guestId: g.id, slug: g.slug, name: g.pname, client: g.pclient, color: g.color, lastVisit: since, items };
    });

  app.get('/api/portal', async (req) => {
    const c = requireClient(req);
    return { client: publicClient(c), projects: projects(c) };
  });

  /** In ein Projekt wechseln: normale Zugangs-Sitzung für diesen Zugang */
  app.post<{ Params: { guestId: string } }>('/api/portal/enter/:guestId', async (req, reply) => {
    const c = requireClient(req);
    const g = core.clients.guests(c.id).find((x) => x.id === req.params.guestId);
    if (!g) throw new HttpError(404, 'Dieses Projekt ist für Sie nicht (mehr) freigegeben.');
    if (!g.name && c.name) run(core.db, 'UPDATE guests SET name = ? WHERE id = ?', c.name, g.id);
    run(core.db, 'UPDATE guests SET last_used_at = ? WHERE id = ?', new Date().toISOString(), g.id);
    core.clients.visit(c.id, g.project_id);
    setSessionCookie(core, reply, core.auth.createSession('guest', g.id, clientIp(req), userAgent(req)));
    core.audit.write({
      projectId: g.project_id,
      principal: null,
      action: 'guest.enter',
      detail: { guest: g.label, via: 'portal', email: c.email },
      ip: clientIp(req)
    });
    return { slug: g.slug };
  });

  app.patch('/api/portal/me', async (req) => {
    const c = requireClient(req);
    const body = parse(z.object({ name: z.string().trim().min(1).max(120).optional(), emailUpdates: z.boolean().optional() }), req.body);
    run(
      core.db,
      'UPDATE clients SET name = COALESCE(?, name), email_updates = COALESCE(?, email_updates) WHERE id = ?',
      body.name ?? null,
      body.emailUpdates === undefined ? null : +body.emailUpdates,
      c.id
    );
    return publicClient(core.clients.byId(c.id)!);
  });

  app.post('/api/portal/password', async (req) => {
    const c = requireClient(req);
    const body = parse(z.object({ current: z.string().max(500), next: z.string().max(500) }), req.body);
    const key = `${clientIp(req)}|${c.id}`;
    if (pwLimiter.blocked(key)) throw new HttpError(429, 'Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.', 'rate');
    if (!verifyPassword(body.current, c.password_hash)) {
      pwLimiter.fail(key);
      throw new HttpError(400, 'Das aktuelle Passwort stimmt nicht.');
    }
    const problem = passwordProblem(body.next);
    if (problem) throw new HttpError(400, problem);
    run(core.db, 'UPDATE clients SET password_hash = ? WHERE id = ?', hashPassword(body.next), c.id);
    // Wer das Passwort ändert, weil jemand anderes es kennt, wirft damit alle anderen Sitzungen hinaus.
    core.clients.destroyAllFor(c.id, req.cookies?.[CLIENT_COOKIE]);
    return { ok: true };
  });

  // ---- Einrichtung und „Passwort vergessen“ --------------------------------------

  const setupClient = (token: string) => {
    const c = core.clients.bySetupToken(token);
    if (!c) throw new HttpError(404, 'Dieser Link ist ungültig oder abgelaufen. Bitte bei VOGELE einen neuen anfordern.', 'link_invalid');
    return c;
  };

  app.get<{ Params: { token: string } }>('/api/portal/setup/:token', async (req) => {
    const c = setupClient(req.params.token);
    return { email: c.email, name: c.name };
  });

  app.post<{ Params: { token: string } }>('/api/portal/setup/:token', async (req, reply) => {
    const c = setupClient(req.params.token);
    const body = parse(z.object({ password: z.string().max(500), name: z.string().trim().min(1).max(120).optional() }), req.body);
    const problem = passwordProblem(body.password);
    if (problem) throw new HttpError(400, problem);
    run(
      core.db,
      'UPDATE clients SET password_hash = ?, name = COALESCE(?, name), setup_token_hash = NULL, setup_expires_at = NULL, last_login_at = ? WHERE id = ?',
      hashPassword(body.password),
      body.name ?? null,
      new Date().toISOString(),
      c.id
    );
    core.clients.destroyAllFor(c.id);
    setClientCookie(reply, secure, core.clients.createSession(c.id, clientIp(req), userAgent(req)));
    return { ok: true };
  });

  /** Antwortet immer gleich, damit niemand herausfindet, welche E-Mails ein Konto haben */
  app.post('/api/portal/forgot', async (req) => {
    const body = parse(z.object({ email: z.string().trim().toLowerCase().max(254) }), req.body);
    const ip = clientIp(req);
    if (forgotLimiter.blocked(ip)) throw new HttpError(429, 'Zu viele Anfragen. Bitte später erneut versuchen.', 'rate');
    forgotLimiter.fail(ip);
    const c = core.clients.byEmail(body.email);
    if (c && c.active && core.mailer.isEnabled() && core.clients.guests(c.id).length) {
      const link = core.clients.issueSetupLink(c.id, { hours: RESET_HOURS });
      core.mailer
        .send({
          to: c.email,
          subject: 'Neues Passwort für das VOGELE Kundenportal',
          text: `Guten Tag${c.name ? ' ' + c.name : ''},\n\nüber diesen Link legen Sie ein neues Passwort fest (gültig ${RESET_HOURS} Stunden):\n\n${link.url}\n\nWenn Sie das nicht angefordert haben, können Sie diese E-Mail ignorieren.\n\nViele Grüße\nVOGELE`
        })
        .catch((e) => core.log('Portal: E-Mail „Passwort vergessen“ fehlgeschlagen', { error: String(e) }));
    }
    return { ok: true, mailEnabled: core.mailer.isEnabled() };
  });

  /** Für die Oberfläche: Kundenkonto zur aktuellen Portal-Sitzung (oder null) */
  app.get('/api/portal/me', async (req) => {
    const c = core.clients.fromToken(req.cookies?.[CLIENT_COOKIE]);
    return { client: c ? publicClient(c) : null };
  });

  app.post('/api/portal/logout', async (req, reply) => {
    const t = req.cookies?.[CLIENT_COOKIE];
    if (t) core.clients.destroySession(t);
    clearClientCookie(reply, secure);
    return { ok: true };
  });
}
