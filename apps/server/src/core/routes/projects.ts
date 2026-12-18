/**
 * Projekte, Mitglieder, eingeschaltete Module, Kundenzugänge, Protokoll, Dateien, Assistent.
 */
import { cleanHtml, textOf } from '@vw/sdk/html';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError } from '@vw/sdk/server';
import { allows, newId, slugify, type Level, type ModuleInfo, type Principal, type Project, type PublicGuest } from '@vw/sdk/shared';
import type { Core } from '../core';
import { all, get, run, tx } from '../../db';
import { sanitizePermissions, type GuestRow } from '../auth';
import { hashPassword, hashToken, newToken, passwordProblem } from '../security';
import { parse, requireUser, sendStoredFile } from '../http';

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  client: string;
  color: string;
  description: string;
  archived: number;
  ai_enabled: number;
  created_at: string;
  created_by: string | null;
}

const COLOR = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Farbe als #RRGGBB angeben');

/** Projekte, Mitglieder, Kundenzugänge, Module je Projekt und Dateizugriff. */
export function projectRoutes(app: FastifyInstance, core: Core) {
  const modulesOf = (projectId: string) =>
    all<{ module_id: string }>(core.db, 'SELECT module_id FROM project_modules WHERE project_id = ?', projectId)
      .map((r) => r.module_id)
      .filter((id) => core.modules.has(id));

  const toProject = (r: ProjectRow): Project => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    client: r.client,
    color: r.color,
    description: r.description,
    archived: !!r.archived,
    createdAt: r.created_at,
    modules: modulesOf(r.id),
    aiEnabled: !!r.ai_enabled
  });

  const moduleInfos = (): ModuleInfo[] =>
    [...core.modules.values()].map((m) => ({
      id: m.def.id,
      name: m.def.name,
      version: m.def.version,
      description: m.def.description,
      icon: m.def.icon,
      guestCapable: m.def.guestLevels.length > 0,
      guestLevels: m.def.guestLevels
    }));

  /** Projekt laden und Mindeststufe prüfen. `manage` = VOGELE mit Projektzugriff. */
  const load = (req: FastifyRequest, idOrSlug: string, need: Level = 'view'): ProjectRow => {
    if (!req.principal) throw new HttpError(401, 'Bitte anmelden.', 'unauthenticated');
    const p = get<ProjectRow>(core.db, 'SELECT * FROM projects WHERE id = ? OR slug = ?', idOrSlug, idOrSlug);
    if (!p) throw new HttpError(404, 'Projekt nicht gefunden.');
    const lvl = core.auth.level(req.principal, p.id);
    if (lvl === 'none') throw new HttpError(404, 'Projekt nicht gefunden.');
    if (!allows(lvl, need)) throw new HttpError(403, 'Dafür fehlt die Berechtigung.');
    return p;
  };

  const visibleProjects = (p: Principal): ProjectRow[] => {
    if (p.kind === 'guest') return all<ProjectRow>(core.db, 'SELECT * FROM projects WHERE id = ?', p.projectId);
    if (p.role === 'admin') return all<ProjectRow>(core.db, 'SELECT * FROM projects ORDER BY archived, name');
    return all<ProjectRow>(
      core.db,
      `SELECT p.* FROM projects p JOIN project_members m ON m.project_id = p.id
      WHERE m.user_id = ? ORDER BY p.archived, p.name`,
      p.id
    );
  };

  app.get('/api/modules', async (req) => {
    if (!req.principal) throw new HttpError(401, 'Bitte anmelden.', 'unauthenticated');
    return moduleInfos();
  });

  app.get('/api/projects', async (req) => {
    if (!req.principal) throw new HttpError(401, 'Bitte anmelden.', 'unauthenticated');
    return visibleProjects(req.principal).map(toProject);
  });

  app.get('/api/projects/:id', async (req) => {
    const p = load(req, (req.params as any).id);
    const pr = req.principal!;
    const levels: Record<string, Level> = {};
    for (const id of modulesOf(p.id)) levels[id] = core.auth.level(pr, p.id, id, core.modules.get(id)!.def.guestLevels);
    const visible = Object.entries(levels)
      .filter(([, l]) => l !== 'none')
      .map(([id]) => id);
    return {
      project: { ...toProject(p), modules: visible },
      levels,
      canManage: core.auth.level(pr, p.id) === 'manage',
      aiEnabled: pr.kind === 'user' && core.ai.isEnabled(p.id),
      aiAvailable: core.ai.globalEnabled()
    };
  });

  app.post('/api/projects', async (req) => {
    const me = requireUser(req);
    const body = parse(
      z.object({
        name: z.string().trim().min(1, 'Bitte einen Namen angeben.').max(120),
        client: z.string().trim().max(120).default(''),
        slug: z.string().trim().max(60).optional(),
        color: COLOR.default('#2d3f54'),
        description: z.string().max(2000).default(''),
        modules: z.array(z.string()).default([])
      }),
      req.body
    );
    let slug = slugify(body.slug || body.name);
    for (let i = 2; get(core.db, 'SELECT 1 FROM projects WHERE slug = ?', slug); i++) slug = `${slugify(body.slug || body.name)}-${i}`;
    const id = newId();
    tx(core.db, () => {
      run(
        core.db,
        `INSERT INTO projects (id, slug, name, client, color, description, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        slug,
        body.name,
        body.client,
        body.color,
        cleanHtml(body.description),
        new Date().toISOString(),
        me.id
      );
      run(core.db, 'INSERT INTO project_members (project_id, user_id) VALUES (?, ?)', id, me.id);
      for (const m of body.modules) if (core.modules.has(m)) run(core.db, 'INSERT OR IGNORE INTO project_modules VALUES (?, ?)', id, m);
    });
    core.audit.write({ projectId: id, principal: me, action: 'project.created', detail: { name: body.name } });
    return toProject(get<ProjectRow>(core.db, 'SELECT * FROM projects WHERE id = ?', id)!);
  });

  app.patch('/api/projects/:id', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(120).optional(),
        client: z.string().trim().max(120).optional(),
        color: COLOR.optional(),
        description: z.string().max(2000).optional(),
        archived: z.boolean().optional(),
        aiEnabled: z.boolean().optional(),
        modules: z.array(z.string()).optional()
      }),
      req.body
    );
    tx(core.db, () => {
      run(
        core.db,
        `UPDATE projects SET name = COALESCE(?, name), client = COALESCE(?, client), color = COALESCE(?, color),
        description = COALESCE(?, description), archived = COALESCE(?, archived), ai_enabled = COALESCE(?, ai_enabled) WHERE id = ?`,
        body.name ?? null,
        body.client ?? null,
        body.color ?? null,
        body.description === undefined ? null : cleanHtml(body.description),
        body.archived === undefined ? null : +body.archived,
        body.aiEnabled === undefined ? null : +body.aiEnabled,
        p.id
      );
      if (body.modules) {
        run(core.db, 'DELETE FROM project_modules WHERE project_id = ?', p.id);
        for (const m of body.modules) if (core.modules.has(m)) run(core.db, 'INSERT OR IGNORE INTO project_modules VALUES (?, ?)', p.id, m);
      }
    });
    core.audit.write({ projectId: p.id, principal: req.principal, action: 'project.updated', detail: body });
    return toProject(get<ProjectRow>(core.db, 'SELECT * FROM projects WHERE id = ?', p.id)!);
  });

  /** Endgültig löschen: nur Admin, mit Bestätigung durch den Projektnamen. Löscht alle Daten und Dateien. */
  app.delete('/api/projects/:id', async (req) => {
    const me = requireUser(req);
    if (me.role !== 'admin') throw new HttpError(403, 'Nur Admins können Projekte löschen.');
    const p = load(req, (req.params as any).id, 'manage');
    const confirm = String((req.query as any).confirm ?? '');
    if (confirm !== p.slug) throw new HttpError(400, `Zur Bestätigung das Projektkürzel „${p.slug}“ angeben.`);
    for (const m of core.modules.values()) m.def.onProjectDelete?.(p.id, m.ctx);
    core.files.removeProject(p.id);
    tx(core.db, () => {
      run(core.db, "DELETE FROM sessions WHERE kind = 'guest' AND subject_id IN (SELECT id FROM guests WHERE project_id = ?)", p.id);
      run(core.db, 'DELETE FROM projects WHERE id = ?', p.id);
      run(core.db, 'DELETE FROM audit WHERE project_id = ?', p.id);
      run(core.db, 'DELETE FROM revisions WHERE project_id = ?', p.id);
    });
    core.audit.write({ projectId: null, principal: me, action: 'project.deleted', detail: { slug: p.slug, name: p.name } });
    return { ok: true };
  });

  // ---- Mitglieder -------------------------------------------------------------------

  app.get('/api/projects/:id/members', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    return all(
      core.db,
      `SELECT u.id, u.name, u.email, u.role FROM users u JOIN project_members m ON m.user_id = u.id
      WHERE m.project_id = ? ORDER BY u.name`,
      p.id
    );
  });

  app.put('/api/projects/:id/members', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const body = parse(z.object({ userIds: z.array(z.string()).max(200) }), req.body);
    tx(core.db, () => {
      run(core.db, 'DELETE FROM project_members WHERE project_id = ?', p.id);
      for (const uid of body.userIds) {
        if (get(core.db, 'SELECT 1 FROM users WHERE id = ?', uid))
          run(core.db, 'INSERT OR IGNORE INTO project_members VALUES (?, ?)', p.id, uid);
      }
    });
    core.audit.write({ projectId: p.id, principal: req.principal, action: 'project.members', detail: { count: body.userIds.length } });
    return { ok: true };
  });

  // ---- Kundenzugänge -----------------------------------------------------------------

  const toGuest = (g: GuestRow): PublicGuest => ({
    id: g.id,
    projectId: g.project_id,
    label: g.label,
    name: g.name,
    email: g.email,
    permissions: JSON.parse(g.permissions || '{}'),
    hasPassword: !!g.password_hash,
    expiresAt: g.expires_at,
    revokedAt: g.revoked_at,
    createdAt: g.created_at,
    lastUsedAt: g.last_used_at,
    portal: (() => {
      const c = g.client_id ? core.clients.byId(g.client_id) : null;
      return c ? { email: c.email, hasPassword: !!c.password_hash, active: !!c.active } : null;
    })()
  });
  const guestLink = (token: string) => `${core.config.publicUrl}/g/${token}`;
  const guestBody = z.object({
    label: z.string().trim().min(1, 'Bitte eine Bezeichnung angeben.').max(120),
    name: z.string().trim().max(120).default(''),
    email: z.string().trim().max(200).default(''),
    permissions: z.record(z.string(), z.string()).default({}),
    password: z.string().max(200).optional(),
    expiresAt: z.string().datetime({ offset: true }).nullable().optional()
  });

  app.get('/api/projects/:id/guests', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    return all<GuestRow>(core.db, 'SELECT * FROM guests WHERE project_id = ? ORDER BY created_at DESC', p.id).map(toGuest);
  });

  app.post('/api/projects/:id/guests', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const body = parse(guestBody, req.body);
    if (body.password) {
      const pr = passwordProblem(body.password);
      if (pr) throw new HttpError(400, pr);
    }
    const id = newId();
    const token = newToken(24);
    run(
      core.db,
      `INSERT INTO guests (id, project_id, label, name, email, token_hash, password_hash, permissions, expires_at, created_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      p.id,
      body.label,
      body.name,
      body.email,
      hashToken(token),
      body.password ? hashPassword(body.password) : null,
      JSON.stringify(sanitizePermissions(body.permissions, core.guestCaps())),
      body.expiresAt ?? null,
      new Date().toISOString(),
      req.principal!.id
    );
    core.audit.write({ projectId: p.id, principal: req.principal, action: 'guest.created', detail: { label: body.label } });
    return { guest: toGuest(get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ?', id)!), link: guestLink(token) };
  });

  app.patch('/api/projects/:id/guests/:gid', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const gid = (req.params as any).gid;
    const g = get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ? AND project_id = ?', gid, p.id);
    if (!g) throw new HttpError(404, 'Zugang nicht gefunden.');
    // Eigenes Schema ohne Standardwerte: fehlende Felder bleiben unverändert
    const body = parse(
      z.object({
        label: z.string().trim().min(1).max(120).optional(),
        name: z.string().trim().max(120).optional(),
        email: z.string().trim().max(200).optional(),
        permissions: z.record(z.string(), z.string()).optional(),
        password: z.string().max(200).optional(),
        expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
        revoked: z.boolean().optional(),
        removePassword: z.boolean().optional()
      }),
      req.body
    );
    if (body.password) {
      const pr = passwordProblem(body.password);
      if (pr) throw new HttpError(400, pr);
    }
    run(
      core.db,
      `UPDATE guests SET label = COALESCE(?, label), name = COALESCE(?, name), email = COALESCE(?, email),
      permissions = COALESCE(?, permissions), expires_at = CASE WHEN ? THEN ? ELSE expires_at END,
      password_hash = CASE WHEN ? THEN NULL WHEN ? IS NOT NULL THEN ? ELSE password_hash END,
      revoked_at = CASE WHEN ? = 1 THEN COALESCE(revoked_at, ?) WHEN ? = 0 THEN NULL ELSE revoked_at END WHERE id = ?`,
      body.label ?? null,
      body.name ?? null,
      body.email ?? null,
      body.permissions ? JSON.stringify(sanitizePermissions(body.permissions, core.guestCaps())) : null,
      body.expiresAt !== undefined ? 1 : 0,
      body.expiresAt ?? null,
      body.removePassword ? 1 : 0,
      body.password ?? null,
      body.password ? hashPassword(body.password) : null,
      body.revoked === undefined ? null : +body.revoked,
      new Date().toISOString(),
      body.revoked === undefined ? null : +body.revoked,
      gid
    );
    if (body.revoked || body.permissions || body.password || body.removePassword) core.auth.destroyAllFor('guest', gid);
    core.audit.write({
      projectId: p.id,
      principal: req.principal,
      action: body.revoked ? 'guest.revoked' : 'guest.updated',
      detail: { label: g.label }
    });
    return toGuest(get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ?', gid)!);
  });

  /**
   * Zugang ins Kundenportal aufnehmen: Kundenkonto zur E-Mail des Zugangs holen oder anlegen.
   * Hat das Konto noch kein Passwort, gibt es einen Einrichtungslink (14 Tage), auf Wunsch per E-Mail.
   */
  app.post('/api/projects/:id/guests/:gid/portal', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const gid = (req.params as any).gid;
    const body = parse(
      z.object({
        email: z.string().trim().toLowerCase().email('Bitte eine gültige E-Mail angeben.').max(254).optional(),
        send: z.boolean().default(false)
      }),
      req.body ?? {}
    );
    const g = get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ? AND project_id = ?', gid, p.id);
    if (!g) throw new HttpError(404, 'Zugang nicht gefunden.');
    const email = body.email ?? g.email.trim().toLowerCase();
    if (!z.string().email().safeParse(email).success)
      throw new HttpError(400, 'Für das Kundenportal braucht der Zugang eine E-Mail-Adresse.');
    if (get(core.db, 'SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'Diese E-Mail gehört zu einem VOGELE-Konto.');
    const c = core.clients.ensure(email, g.name, req.principal!.id);
    if (!c.active) throw new HttpError(409, 'Dieses Kundenkonto ist gesperrt.');
    run(core.db, 'UPDATE guests SET client_id = ?, email = ? WHERE id = ?', c.id, email, gid);
    let setupLink: { url: string; expiresAt: string } | null = null;
    let mailed = false;
    if (!c.password_hash) {
      setupLink = core.clients.issueSetupLink(c.id);
      if (body.send) {
        if (!core.mailer.isEnabled())
          throw new HttpError(409, 'Der E-Mail-Versand ist nicht eingerichtet. Bitte den Link selbst schicken.');
        const pr = get<{ name: string }>(core.db, 'SELECT name FROM projects WHERE id = ?', p.id)!;
        await core.mailer
          .send({
            to: email,
            subject: `Einladung ins VOGELE Kundenportal: ${pr.name}`,
            text: `Guten Tag${g.name ? ' ' + g.name : ''},\n\nVOGELE hat Ihnen Zugang zum Projekt „${pr.name}“ eingerichtet. Über diesen Link legen Sie Ihr Passwort fest (gültig bis ${new Date(setupLink.expiresAt).toLocaleDateString('de-DE')}):\n\n${setupLink.url}\n\nDanach melden Sie sich unter ${core.config.publicUrl}/login mit Ihrer E-Mail und dem Passwort an und sehen alle Ihre Projekte an einem Ort.\n\nViele Grüße\nVOGELE`
          })
          .catch((e) => {
            throw new HttpError(502, `Die E-Mail konnte nicht gesendet werden: ${String((e as Error).message ?? e).slice(0, 200)}`);
          });
        mailed = true;
      }
    }
    core.audit.write({ projectId: p.id, principal: req.principal, action: 'guest.portal', detail: { label: g.label, email, mailed } });
    return { guest: toGuest(get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ?', gid)!), setupLink, mailed };
  });

  app.delete('/api/projects/:id/guests/:gid/portal', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const gid = (req.params as any).gid;
    const g = get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ? AND project_id = ?', gid, p.id);
    if (!g) throw new HttpError(404, 'Zugang nicht gefunden.');
    run(core.db, 'UPDATE guests SET client_id = NULL WHERE id = ?', gid);
    core.auth.destroyAllFor('guest', gid);
    core.audit.write({ projectId: p.id, principal: req.principal, action: 'guest.portal_removed', detail: { label: g.label } });
    return toGuest(get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ?', gid)!);
  });

  /** Neuer Link für einen Zugang (alter Link wird ungültig) */
  app.post('/api/projects/:id/guests/:gid/link', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const gid = (req.params as any).gid;
    const g = get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ? AND project_id = ?', gid, p.id);
    if (!g) throw new HttpError(404, 'Zugang nicht gefunden.');
    const token = newToken(24);
    run(core.db, 'UPDATE guests SET token_hash = ? WHERE id = ?', hashToken(token), gid);
    core.auth.destroyAllFor('guest', gid);
    core.audit.write({ projectId: p.id, principal: req.principal, action: 'guest.link_renewed', detail: { label: g.label } });
    return { link: guestLink(token) };
  });

  app.delete('/api/projects/:id/guests/:gid', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const gid = (req.params as any).gid;
    const g = get<GuestRow>(core.db, 'SELECT * FROM guests WHERE id = ? AND project_id = ?', gid, p.id);
    if (!g) throw new HttpError(404, 'Zugang nicht gefunden.');
    core.auth.destroyAllFor('guest', gid);
    run(core.db, 'DELETE FROM guests WHERE id = ?', gid);
    core.audit.write({ projectId: p.id, principal: req.principal, action: 'guest.deleted', detail: { label: g.label } });
    return { ok: true };
  });

  // ---- Protokoll, Dateien ------------------------------------------------------------

  app.get('/api/projects/:id/audit', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    return core.audit.list(p.id, 200, Number((req.query as any).before) || undefined);
  });

  app.get('/api/projects/:id/storage', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    return core.files.usage(p.id);
  });

  app.get('/api/files/:fid', async (req, reply) => {
    const row = core.files.row((req.params as any).fid);
    if (!row || !req.principal) throw new HttpError(404, 'Datei nicht gefunden.');
    const mod = core.modules.get(row.module_id);
    const lvl = core.auth.level(req.principal, row.project_id, row.module_id, mod?.def.guestLevels ?? []);
    // Modul muss im Projekt eingeschaltet sein, und das Modul darf weiter einschränken.
    if (lvl === 'none' || !mod || !modulesOf(row.project_id).includes(row.module_id)) throw new HttpError(404, 'Datei nicht gefunden.');
    if (mod.def.canReadFile && !mod.def.canReadFile(row.id, req.principal, mod.ctx)) throw new HttpError(404, 'Datei nicht gefunden.');
    return sendStoredFile(core, reply, row.id, (req.query as any).download !== '1');
  });

  // ---- Anwesenheit ------------------------------------------------------------------

  /**
   * Lebenszeichen: „ich habe <resource> offen“ (alle 15 s). Antwort: wer sonst gerade da ist.
   * resource = <modul>:<art>:<id>, z. B. notes:note:abc123. Mit leave: true abmelden.
   */
  app.post('/api/projects/:id/presence', async (req) => {
    const p = load(req, (req.params as any).id);
    const body = parse(
      z.object({
        resource: z.string().regex(/^[a-z][a-z0-9]{1,30}:[a-z]{1,20}:[A-Za-z0-9_-]{1,64}$/, 'Ungültige Angabe'),
        editing: z.boolean().default(false),
        leave: z.boolean().default(false)
      }),
      req.body
    );
    const mod = body.resource.split(':')[0];
    const lvl = core.auth.level(req.principal, p.id, mod, core.modules.get(mod)?.def.guestLevels ?? []);
    if (!core.modules.has(mod) || !modulesOf(p.id).includes(mod) || lvl === 'none') throw new HttpError(404, 'Nicht gefunden.');
    if (body.leave) {
      core.presence.leave(p.id, body.resource, req.principal!);
      return { viewers: [] };
    }
    return { viewers: core.presence.beat(p.id, body.resource, req.principal!, body.editing) };
  });

  // ---- Claude-Assistent ----------------------------------------------------------------

  app.post('/api/projects/:id/assistant', async (req) => {
    const p = load(req, (req.params as any).id, 'manage');
    const body = parse(
      z.object({
        messages: z
          .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(20000) }))
          .min(1)
          .max(40)
      }),
      req.body
    );
    if (body.messages[body.messages.length - 1].role !== 'user') throw new HttpError(400, 'Die letzte Nachricht muss vom Nutzer kommen.');
    const context = modulesOf(p.id)
      .map((id) => {
        const m = core.modules.get(id)!;
        return m.def.assistantContext?.(p.id, m.ctx);
      })
      .filter(Boolean)
      .join('\n\n');
    const system = [
      'Du bist der Assistent im VOGELE Workspace, einer Arbeitsumgebung der Designagentur VOGELE für Kundenprojekte.',
      'Du hilfst beim Schreiben von Website-Texten, Präsentationen (V-SPACE), Fragebögen und Notizen.',
      'Antworte auf Deutsch, knapp und konkret. Schreibe Texte so, dass man sie direkt übernehmen kann.',
      'Du kannst nichts selbst im Workspace ändern; der Nutzer übernimmt deine Vorschläge.',
      `Projekt: ${p.name}${p.client ? ` für ${p.client}` : ''}.`,
      p.description ? `Projektbeschreibung: ${textOf(p.description)}` : '',
      context ? `Inhalte im Projekt (Auszug):\n${context}` : ''
    ]
      .filter(Boolean)
      .join('\n');
    const answer = await core.ai.chat(p.id, system, body.messages);
    return { answer };
  });
}
