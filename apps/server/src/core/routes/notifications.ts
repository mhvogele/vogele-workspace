/**
 * Benachrichtigungen der angemeldeten Person (Glocke) und ihre Einstellungen,
 * dazu für Admins die E-Mail-Einrichtung (SMTP) mit Testversand.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '@vw/sdk/server';
import type { Core } from '../core';
import { parse, requireAdmin, requireUser } from '../http';

/** Glocke, persönliche Einstellungen und E-Mail-Versand in der Verwaltung. */
export function notificationRoutes(app: FastifyInstance, core: Core) {
  app.get('/api/notifications', async (req) => {
    const me = requireUser(req);
    const limit = Math.min(Math.max(Number((req.query as any).limit) || 30, 1), 100);
    return core.notifier.list(me.id, limit);
  });

  app.post('/api/notifications/read', async (req) => {
    const me = requireUser(req);
    const body = parse(z.object({ ids: z.array(z.string().max(40)).max(200).optional(), all: z.boolean().optional() }), req.body);
    core.notifier.markRead(me.id, body.all ? 'all' : (body.ids ?? []));
    return core.notifier.list(me.id, 1).unread;
  });

  app.get('/api/me/notification-settings', async (req) => {
    const me = requireUser(req);
    const prefs = core.notifier.prefs(me.id);
    return {
      mailEnabled: core.mailer.isEnabled(),
      email: me.email,
      types: core.notifier.allTypes().map((t) => ({ type: t.key, label: t.label, module: t.moduleName, ...prefs.get(t.key)! }))
    };
  });

  app.put('/api/me/notification-settings', async (req) => {
    const me = requireUser(req);
    const body = parse(
      z.object({ prefs: z.array(z.object({ type: z.string().max(80), inApp: z.boolean(), email: z.boolean() })).max(200) }),
      req.body
    );
    core.notifier.setPrefs(me.id, body.prefs);
    return { ok: true };
  });

  // ---- E-Mail-Einrichtung (nur Admin) --------------------------------------------

  app.get('/api/admin/mail', async (req) => {
    requireAdmin(req);
    const c = core.mailer.config();
    return {
      host: c.host,
      port: c.port,
      secure: c.secure,
      user: c.user,
      from: c.from,
      passSet: !!c.pass,
      source: c.source,
      enabled: core.mailer.isEnabled()
    };
  });

  app.put('/api/admin/mail', async (req) => {
    const admin = requireAdmin(req);
    const body = parse(
      z.object({
        host: z
          .string()
          .trim()
          .max(200)
          .regex(/^[A-Za-z0-9.-]*$/, 'Bitte nur den Servernamen angeben, z. B. mail.example.de'),
        port: z.number().int().min(1).max(65535),
        secure: z.boolean(),
        user: z.string().trim().max(200),
        from: z
          .string()
          .trim()
          .max(200)
          .refine(
            (v) => v === '' || /^[^<>]*<?[^@\s<>]+@[^@\s<>]+>?$/.test(v),
            'Absender: bitte eine E-Mail-Adresse, z. B. VOGELE Workspace <workspace@example.de>'
          ),
        /** Leer lassen = unverändert, null = löschen */
        pass: z.string().max(400).nullable().optional()
      }),
      req.body
    );
    core.settings.set('core', 'smtp', { host: body.host, port: body.port, secure: body.secure, user: body.user, from: body.from });
    if (body.pass === null) core.settings.setSecret('core', 'smtp_pass', '');
    else if (body.pass) core.settings.setSecret('core', 'smtp_pass', body.pass);
    core.audit.write({
      projectId: null,
      principal: admin,
      action: 'settings.mail',
      detail: { host: body.host, user: body.user, passChanged: body.pass !== undefined && body.pass !== '' }
    });
    return { ok: true };
  });

  app.post('/api/admin/mail/test', async (req) => {
    const admin = requireAdmin(req);
    if (!core.mailer.isEnabled()) throw new HttpError(409, 'Der E-Mail-Versand ist noch nicht eingerichtet (Server und Absender fehlen).');
    try {
      await core.mailer.send({
        to: admin.email,
        subject: 'Test aus dem VOGELE Workspace',
        text: 'Der E-Mail-Versand funktioniert. Diese Nachricht wurde über die Admin-Einstellungen ausgelöst.'
      });
    } catch (e) {
      throw new HttpError(502, `Die Test-E-Mail konnte nicht gesendet werden: ${String((e as Error).message ?? e).slice(0, 300)}`);
    }
    return { ok: true, to: admin.email };
  });
}
