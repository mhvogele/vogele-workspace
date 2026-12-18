/**
 * Verwaltung der VOGELE-Konten (nur Admin) und der Workspace-Einstellungen.
 *
 * Es gibt keine Selbstregistrierung. Ein Admin legt Konten an und bekommt einen
 * Einrichtungslink (7 Tage gültig), den er der Person schickt. Darüber setzt sie ihr Passwort.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '@vw/sdk/server';
import { newId, type PublicUser } from '@vw/sdk/shared';
import type { Core } from '../core';
import { all, get, run } from '../../db';
import type { UserRow } from '../auth';
import { hashToken, newToken } from '../security';
import { parse, requireAdmin } from '../http';
import { DEFAULT_MODEL } from '../ai';

/** VOGELE-Konto in der Form für die Oberfläche (ohne Passwort-Hash). */
export const publicUser = (u: UserRow): PublicUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  active: !!u.active,
  createdAt: u.created_at,
  lastLoginAt: u.last_login_at
});

const SETUP_DAYS = 7;

/** Legt einen Einrichtungslink an und gibt ihn zurück (das Token wird nur gehasht gespeichert). */
export function issueSetupLink(core: Core, userId: string): { url: string; expiresAt: string } {
  const token = newToken();
  const expiresAt = new Date(Date.now() + SETUP_DAYS * 864e5).toISOString();
  run(core.db, 'UPDATE users SET setup_token_hash = ?, setup_expires_at = ? WHERE id = ?', hashToken(token), expiresAt, userId);
  return { url: `${core.config.publicUrl}/einrichten/${token}`, expiresAt };
}

/** Beim ersten Start: Admin aus ADMIN_EMAIL anlegen und Einrichtungslink ins Log schreiben. */
export function bootstrapAdmin(core: Core): { url: string } | null {
  const count = get<{ c: number }>(core.db, 'SELECT COUNT(*) c FROM users')!.c;
  if (count > 0 || !core.config.adminEmail) return null;
  const id = newId();
  run(
    core.db,
    'INSERT INTO users (id, email, name, role, active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
    id,
    core.config.adminEmail,
    core.config.adminEmail.split('@')[0],
    'admin',
    new Date().toISOString()
  );
  const link = issueSetupLink(core, id);
  core.log('Erster Admin angelegt. Passwort über diesen Link setzen (7 Tage gültig):', { email: core.config.adminEmail, link: link.url });
  return link;
}

/** Konten verwalten (nur Admins): anlegen, ändern, sperren, Einrichtungs-Link erneuern. */
export function userRoutes(app: FastifyInstance, core: Core) {
  app.get('/api/admin/users', async (req) => {
    requireAdmin(req);
    return all<UserRow>(core.db, 'SELECT * FROM users ORDER BY name').map(publicUser);
  });

  /** Liste aller aktiven Konten (für Projektmitglieder) – für alle VOGELE-Konten sichtbar */
  app.get('/api/users', async (req) => {
    if (req.principal?.kind !== 'user') throw new HttpError(403, 'Nur für VOGELE-Konten.');
    return all<UserRow>(core.db, 'SELECT * FROM users WHERE active = 1 ORDER BY name').map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email
    }));
  });

  app.post('/api/admin/users', async (req) => {
    const admin = requireAdmin(req);
    const body = parse(
      z.object({
        email: z.string().trim().toLowerCase().email('Bitte eine gültige E-Mail angeben.'),
        name: z.string().trim().min(1).max(120),
        role: z.enum(['admin', 'member']).default('member')
      }),
      req.body
    );
    if (get(core.db, 'SELECT 1 FROM users WHERE email = ?', body.email))
      throw new HttpError(409, 'Es gibt schon ein Konto mit dieser E-Mail.');
    const id = newId();
    run(
      core.db,
      'INSERT INTO users (id, email, name, role, active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      id,
      body.email,
      body.name,
      body.role,
      new Date().toISOString()
    );
    const link = issueSetupLink(core, id);
    core.audit.write({ projectId: null, principal: admin, action: 'user.created', detail: { email: body.email, role: body.role } });
    return { user: publicUser(get<UserRow>(core.db, 'SELECT * FROM users WHERE id = ?', id)!), setupLink: link };
  });

  app.patch('/api/admin/users/:id', async (req) => {
    const admin = requireAdmin(req);
    const id = (req.params as any).id as string;
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(120).optional(),
        role: z.enum(['admin', 'member']).optional(),
        active: z.boolean().optional()
      }),
      req.body
    );
    const u = get<UserRow>(core.db, 'SELECT * FROM users WHERE id = ?', id);
    if (!u) throw new HttpError(404, 'Konto nicht gefunden.');
    const demotesLastAdmin =
      u.role === 'admin' &&
      (body.role === 'member' || body.active === false) &&
      get<{ c: number }>(core.db, "SELECT COUNT(*) c FROM users WHERE role = 'admin' AND active = 1")!.c <= 1;
    if (demotesLastAdmin) throw new HttpError(409, 'Der letzte Admin kann nicht entfernt oder herabgestuft werden.');
    run(
      core.db,
      'UPDATE users SET name = COALESCE(?, name), role = COALESCE(?, role), active = COALESCE(?, active) WHERE id = ?',
      body.name ?? null,
      body.role ?? null,
      body.active === undefined ? null : body.active ? 1 : 0,
      id
    );
    if (body.active === false) core.auth.destroyAllFor('user', id);
    core.audit.write({ projectId: null, principal: admin, action: 'user.updated', detail: { email: u.email, ...body } });
    return publicUser(get<UserRow>(core.db, 'SELECT * FROM users WHERE id = ?', id)!);
  });

  /** Neuen Einrichtungslink erzeugen (z. B. Passwort vergessen) */
  app.post('/api/admin/users/:id/setup-link', async (req) => {
    const admin = requireAdmin(req);
    const id = (req.params as any).id as string;
    const u = get<UserRow>(core.db, 'SELECT * FROM users WHERE id = ?', id);
    if (!u) throw new HttpError(404, 'Konto nicht gefunden.');
    core.audit.write({ projectId: null, principal: admin, action: 'user.setup_link', detail: { email: u.email } });
    return issueSetupLink(core, id);
  });

  // ---- Workspace-Einstellungen ----------------------------------------------------

  app.get('/api/admin/settings', async (req) => {
    requireAdmin(req);
    const key = core.ai.apiKey();
    return {
      aiEnabled: core.settings.get('core', 'ai_enabled', false),
      aiModel: core.ai.model(),
      aiKeySet: !!key,
      aiKeySource: core.settings.getSecret('core', 'anthropic_api_key') ? 'settings' : key ? 'env' : 'none',
      aiKeyHint: key ? `…${key.slice(-4)}` : '',
      defaultModel: DEFAULT_MODEL,
      version: core.config.version,
      modules: [...core.modules.values()].map((m) => ({ id: m.def.id, name: m.def.name, version: m.def.version }))
    };
  });

  app.put('/api/admin/settings', async (req) => {
    const admin = requireAdmin(req);
    const body = parse(
      z.object({
        aiEnabled: z.boolean().optional(),
        aiModel: z
          .string()
          .trim()
          .regex(/^claude-[a-z0-9-]+$/, 'Unbekannter Modellname')
          .optional(),
        aiKey: z.string().trim().max(400).optional()
      }),
      req.body
    );
    if (body.aiEnabled !== undefined) core.settings.set('core', 'ai_enabled', body.aiEnabled);
    if (body.aiModel) core.settings.set('core', 'ai_model', body.aiModel);
    if (body.aiKey !== undefined) core.settings.setSecret('core', 'anthropic_api_key', body.aiKey);
    core.audit.write({
      projectId: null,
      principal: admin,
      action: 'settings.updated',
      detail: { aiEnabled: body.aiEnabled, aiModel: body.aiModel, aiKeyChanged: body.aiKey !== undefined }
    });
    return { ok: true };
  });

  app.get('/api/admin/audit', async (req) => {
    requireAdmin(req);
    const before = Number((req.query as any).before) || undefined;
    return core.audit.list(null, 200, before);
  });
}
