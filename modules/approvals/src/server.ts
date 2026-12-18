/**
 * Modul „Freigaben“: Entwürfe (PDF, PNG, JPG, WebP) hochladen, Kunde markiert direkt
 * im Bild und gibt frei oder bittet um Änderung.
 *
 *  - Jede Datei ist eine Version (v1, v2 …) eines Freigabe-Elements.
 *  - Markierungen hängen an einer Version und Seite, Position relativ (0–1).
 *  - Entscheidungen sind ein unveränderliches Protokoll: Name, Zeit, Version,
 *    SHA-256 der Datei, IP-Adresse und Browser. Es gibt keine Route zum Ändern oder Löschen.
 *  - Ein Element mit Entscheidungen lässt sich nicht löschen, nur archivieren.
 *  - Eine neue Version setzt den Status wieder auf „offen“.
 *
 * Stufen: view = ansehen, comment = markieren und entscheiden, manage = VOGELE.
 */
import { z } from 'zod';
import { badRequest, conflict, defineServerModule, forbidden, notFound, raw, sendFile, sha256Hex } from '@vw/sdk/server';
import { newId, type Principal } from '@vw/sdk/shared';
import { cleanHtml } from '@vw/sdk/html';

/** Erlaubte Dateitypen für Entwürfe. */
export const ACCEPT = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

interface ItemRow {
  id: string;
  project_id: string;
  title: string;
  description: string;
  status: 'open' | 'approved' | 'changes';
  archived: number;
  due_date: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}
interface VersionRow {
  id: string;
  item_id: string;
  project_id: string;
  number: number;
  file_id: string;
  file_name: string;
  mime: string;
  size: number;
  sha256: string;
  note: string;
  created_by_name: string;
  created_at: string;
}
interface MarkRow {
  id: string;
  item_id: string;
  version_id: string;
  project_id: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  author_kind: string;
  author_id: string;
  author_name: string;
  resolved: number;
  created_at: string;
}
interface DecisionRow {
  id: string;
  item_id: string;
  version_id: string;
  version_number: number;
  project_id: string;
  decision: 'approved' | 'changes';
  comment: string;
  name: string;
  principal_kind: string;
  principal_id: string;
  ip: string;
  user_agent: string;
  sha256: string;
  created_at: string;
}

const who = (p: Principal) => p.name || p.email;
const isStaff = (p: Principal) => p.kind === 'user';

export default defineServerModule({
  id: 'approvals',
  name: 'Freigaben',
  version: '1.0.0',
  description: 'Entwürfe hochladen, im Bild markieren lassen und Freigaben mit Protokoll einholen.',
  icon: 'check',
  guestLevels: ['view', 'comment'],
  notifications: [
    { type: 'decided', label: 'Freigabe erteilt oder Änderungen gewünscht', email: true },
    { type: 'mark', label: 'Neue Anmerkung in einem Entwurf' },
    { type: 'version', label: 'Neue Version eines Entwurfs hochgeladen' }
  ],
  migrations: [
    {
      id: '001-start',
      sql: `CREATE TABLE m_approvals_items (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', archived INTEGER NOT NULL DEFAULT 0, due_date TEXT,
      created_by_name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX m_approvals_items_project ON m_approvals_items(project_id, archived, updated_at);
    CREATE TABLE m_approvals_versions (
      id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES m_approvals_items(id), project_id TEXT NOT NULL,
      number INTEGER NOT NULL, file_id TEXT NOT NULL, file_name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
      sha256 TEXT NOT NULL, note TEXT NOT NULL, created_by_name TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(item_id, number));
    CREATE TABLE m_approvals_marks (
      id TEXT PRIMARY KEY, item_id TEXT NOT NULL, version_id TEXT NOT NULL REFERENCES m_approvals_versions(id), project_id TEXT NOT NULL,
      page INTEGER NOT NULL, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL DEFAULT 0, h REAL NOT NULL DEFAULT 0,
      text TEXT NOT NULL, author_kind TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE INDEX m_approvals_marks_version ON m_approvals_marks(version_id, page);
    CREATE TABLE m_approvals_decisions (
      id TEXT PRIMARY KEY, item_id TEXT NOT NULL, version_id TEXT NOT NULL, version_number INTEGER NOT NULL, project_id TEXT NOT NULL,
      decision TEXT NOT NULL, comment TEXT NOT NULL, name TEXT NOT NULL, principal_kind TEXT NOT NULL, principal_id TEXT NOT NULL,
      ip TEXT NOT NULL, user_agent TEXT NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX m_approvals_decisions_item ON m_approvals_decisions(item_id, created_at);
    CREATE TRIGGER m_approvals_decisions_no_update BEFORE UPDATE ON m_approvals_decisions
      BEGIN SELECT RAISE(ABORT, 'Freigabeprotokoll ist unveränderlich'); END`
    },
    {
      id: '002-sends',
      sql: `CREATE TABLE m_approvals_sends (
      id TEXT PRIMARY KEY, item_id TEXT NOT NULL, project_id TEXT NOT NULL, version_number INTEGER,
      to_name TEXT NOT NULL, by_name TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX m_approvals_sends_item ON m_approvals_sends(item_id, created_at)`
    }
  ],

  routes(r, ctx) {
    const loadItem = (projectId: string, id: string) => {
      const it = ctx.db.get<ItemRow>('SELECT * FROM m_approvals_items WHERE id = ? AND project_id = ?', id, projectId);
      if (!it) throw notFound('Freigabe nicht gefunden.');
      return it;
    };
    const loadVersion = (projectId: string, vid: string) => {
      const v = ctx.db.get<VersionRow>('SELECT * FROM m_approvals_versions WHERE id = ? AND project_id = ?', vid, projectId);
      if (!v) throw notFound('Version nicht gefunden.');
      return v;
    };
    const latest = (itemId: string) =>
      ctx.db.get<VersionRow>('SELECT * FROM m_approvals_versions WHERE item_id = ? ORDER BY number DESC LIMIT 1', itemId);
    const toVersion = (v: VersionRow) => ({
      id: v.id,
      number: v.number,
      fileName: v.file_name,
      mime: v.mime,
      size: v.size,
      sha256: v.sha256,
      note: v.note,
      createdByName: v.created_by_name,
      createdAt: v.created_at,
      url: `/api/files/${v.file_id}`
    });
    const toMark = (m: MarkRow, p: Principal) => ({
      id: m.id,
      versionId: m.version_id,
      page: m.page,
      x: m.x,
      y: m.y,
      w: m.w,
      h: m.h,
      text: m.text,
      authorName: m.author_name,
      authorKind: m.author_kind,
      resolved: !!m.resolved,
      createdAt: m.created_at,
      mine: m.author_kind === p.kind && m.author_id === p.id
    });
    const toDecision = (d: DecisionRow, p: Principal) => ({
      id: d.id,
      versionId: d.version_id,
      versionNumber: d.version_number,
      decision: d.decision,
      comment: d.comment,
      name: d.name,
      createdAt: d.created_at,
      sha256: d.sha256,
      // IP und Browser sieht nur VOGELE (Nachweis), nicht andere Kunden
      ...(isStaff(p) ? { ip: d.ip, userAgent: d.user_agent, principalKind: d.principal_kind } : {})
    });
    const summary = (it: ItemRow) => {
      const v = latest(it.id);
      const open = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM m_approvals_marks WHERE item_id = ? AND resolved = 0', it.id)!.n;
      return {
        id: it.id,
        title: it.title,
        description: it.description,
        status: it.status,
        archived: !!it.archived,
        dueDate: it.due_date,
        createdByName: it.created_by_name,
        createdAt: it.created_at,
        updatedAt: it.updated_at,
        currentVersion: v ? toVersion(v) : null,
        openMarks: open
      };
    };
    const touch = (id: string, status?: ItemRow['status']) =>
      ctx.db.run(
        `UPDATE m_approvals_items SET updated_at = ?${status ? ', status = ?' : ''} WHERE id = ?`,
        ...[new Date().toISOString(), ...(status ? [status] : []), id]
      );

    r.get('/items', { level: 'view' }, (req) => {
      const all = req.query.archived === '1';
      return ctx.db
        .all<ItemRow>(
          `SELECT * FROM m_approvals_items WHERE project_id = ? ${all ? '' : 'AND archived = 0'} ORDER BY updated_at DESC`,
          req.projectId
        )
        .map(summary);
    });

    r.post(
      '/items',
      {
        level: 'manage',
        body: z.object({
          title: z.string().trim().min(1).max(200),
          description: z.string().max(5000).default(''),
          dueDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable()
            .default(null)
        })
      },
      (req) => {
        const id = newId();
        const now = new Date().toISOString();
        ctx.db.run(
          `INSERT INTO m_approvals_items (id, project_id, title, description, status, due_date, created_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
          id,
          req.projectId,
          req.body.title,
          cleanHtml(req.body.description),
          req.body.dueDate,
          who(req.principal),
          now,
          now
        );
        ctx.audit.log(req, 'approval.created', { id, title: req.body.title });
        return summary(loadItem(req.projectId, id));
      }
    );

    r.get('/items/:id', { level: 'view' }, (req) => {
      const it = loadItem(req.projectId, req.params.id);
      const versions = ctx.db
        .all<VersionRow>('SELECT * FROM m_approvals_versions WHERE item_id = ? ORDER BY number DESC', it.id)
        .map(toVersion);
      const marks = ctx.db
        .all<MarkRow>('SELECT * FROM m_approvals_marks WHERE item_id = ? ORDER BY created_at', it.id)
        .map((m) => toMark(m, req.principal));
      const decisions = ctx.db
        .all<DecisionRow>('SELECT * FROM m_approvals_decisions WHERE item_id = ? ORDER BY created_at DESC', it.id)
        .map((d) => toDecision(d, req.principal));
      // Wann an wen geschickt wurde, sieht nur VOGELE
      const sends = isStaff(req.principal)
        ? ctx.db
            .all<{ to_name: string; by_name: string; version_number: number | null; created_at: string }>(
              'SELECT * FROM m_approvals_sends WHERE item_id = ? ORDER BY created_at DESC',
              it.id
            )
            .map((s) => ({ toName: s.to_name, byName: s.by_name, versionNumber: s.version_number, createdAt: s.created_at }))
        : [];
      return { ...summary(it), versions, marks, decisions, sends };
    });

    /** VOGELE hat die Freigabe an einen Kunden geschickt (Link per E-Mail): vermerken */
    r.post('/items/:id/sent', { level: 'manage', body: z.object({ toName: z.string().trim().min(1).max(200) }) }, (req) => {
      const it = loadItem(req.projectId, req.params.id);
      const v = latest(it.id);
      ctx.db.run(
        'INSERT INTO m_approvals_sends (id, item_id, project_id, version_number, to_name, by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        newId(),
        it.id,
        req.projectId,
        v?.number ?? null,
        req.body.toName,
        who(req.principal),
        new Date().toISOString()
      );
      ctx.audit.log(req, 'approval.sent', { id: it.id, to: req.body.toName });
      return { ok: true };
    });

    r.patch(
      '/items/:id',
      {
        level: 'manage',
        body: z.object({
          title: z.string().trim().min(1).max(200).optional(),
          description: z.string().max(5000).optional(),
          archived: z.boolean().optional(),
          dueDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable()
            .optional()
        })
      },
      (req) => {
        const it = loadItem(req.projectId, req.params.id);
        const b = req.body;
        ctx.db.run(
          'UPDATE m_approvals_items SET title = ?, description = ?, archived = ?, due_date = ?, updated_at = ? WHERE id = ?',
          b.title ?? it.title,
          b.description === undefined ? it.description : cleanHtml(b.description),
          b.archived === undefined ? it.archived : +b.archived,
          b.dueDate === undefined ? it.due_date : b.dueDate,
          new Date().toISOString(),
          it.id
        );
        ctx.audit.log(req, 'approval.updated', { id: it.id, ...b });
        return summary(loadItem(req.projectId, it.id));
      }
    );

    r.delete('/items/:id', { level: 'manage' }, (req) => {
      const it = loadItem(req.projectId, req.params.id);
      const decided = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM m_approvals_decisions WHERE item_id = ?', it.id)!.n;
      if (decided) throw conflict('Zu dieser Freigabe gibt es Entscheidungen im Protokoll. Sie kann nur archiviert werden.');
      const files = ctx.db.all<{ file_id: string }>('SELECT file_id FROM m_approvals_versions WHERE item_id = ?', it.id);
      ctx.db.tx(() => {
        ctx.db.run('DELETE FROM m_approvals_marks WHERE item_id = ?', it.id);
        ctx.db.run('DELETE FROM m_approvals_versions WHERE item_id = ?', it.id);
        ctx.db.run('DELETE FROM m_approvals_items WHERE id = ?', it.id);
      });
      for (const f of files) ctx.files.remove(f.file_id);
      ctx.audit.log(req, 'approval.deleted', { id: it.id, title: it.title });
      return { ok: true };
    });

    /** Neue Version hochladen (Feld „file“, optional Feld „note“) */
    r.upload('/items/:id/versions', { level: 'manage', accept: ACCEPT, maxFiles: 1 }, (req, files) => {
      const it = loadItem(req.projectId, req.params.id);
      if (it.archived) throw conflict('Die Freigabe ist archiviert.');
      const file = files[0];
      if (!file || files.length !== 1) throw badRequest('Bitte genau eine Datei hochladen.');
      if (!sniffOk(file.mime, file.data)) throw badRequest('Der Dateiinhalt passt nicht zum Dateityp.');
      const info = ctx.files.save({
        projectId: req.projectId,
        name: file.name,
        mime: file.mime,
        data: file.data,
        createdBy: req.principal.id
      });
      const number = (latest(it.id)?.number ?? 0) + 1;
      const id = newId();
      ctx.db.run(
        `INSERT INTO m_approvals_versions (id, item_id, project_id, number, file_id, file_name, mime, size, sha256, note, created_by_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        it.id,
        req.projectId,
        number,
        info.id,
        info.name,
        file.mime,
        file.data.length,
        sha256Hex(file.data),
        (req.body.note ?? '').slice(0, 2000),
        who(req.principal),
        new Date().toISOString()
      );
      touch(it.id, 'open');
      ctx.audit.log(req, 'approval.version', { id: it.id, version: number, file: info.name });
      ctx.events.emit('approvals.version', { projectId: req.projectId, itemId: it.id, version: number });
      ctx.notify.send({
        projectId: req.projectId,
        type: 'version',
        actor: req.principal,
        path: `/${it.id}`,
        clients: true,
        groupKey: it.id,
        title: `${it.title}: Version ${number} zur Freigabe`,
        body: `von ${who(req.principal)}${req.body.note ? `\n${req.body.note}` : ''}`
      });
      return toVersion(loadVersion(req.projectId, id));
    });

    r.get('/versions/:vid/file', { level: 'view' }, (req) =>
      sendFile(loadVersion(req.projectId, req.params.vid).file_id, req.query.download !== '1')
    );

    // ---- Markierungen im Bild -----------------------------------------------------------

    const rel = z.number().min(0).max(1);
    r.post(
      '/versions/:vid/marks',
      {
        level: 'comment',
        body: z.object({
          page: z.number().int().min(1).max(2000).default(1),
          x: rel,
          y: rel,
          w: rel.default(0),
          h: rel.default(0),
          text: z.string().trim().min(1).max(4000)
        })
      },
      (req) => {
        const v = loadVersion(req.projectId, req.params.vid);
        const it = loadItem(req.projectId, v.item_id);
        if (it.archived) throw conflict('Die Freigabe ist archiviert.');
        const b = req.body;
        if (b.x + b.w > 1.0001 || b.y + b.h > 1.0001) throw badRequest('Die Markierung liegt außerhalb des Entwurfs.');
        const id = newId();
        ctx.db.run(
          `INSERT INTO m_approvals_marks (id, item_id, version_id, project_id, page, x, y, w, h, text, author_kind, author_id, author_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          it.id,
          v.id,
          req.projectId,
          b.page,
          b.x,
          b.y,
          b.w,
          b.h,
          b.text,
          req.principal.kind,
          req.principal.id,
          who(req.principal),
          new Date().toISOString()
        );
        touch(it.id);
        ctx.audit.log(req, 'approval.mark', { id: it.id, version: v.number });
        ctx.notify.send({
          projectId: req.projectId,
          type: 'mark',
          actor: req.principal,
          path: `/${it.id}`,
          groupKey: v.id,
          title: `${it.title}: neue Anmerkung von ${who(req.principal)}`,
          body: b.text.slice(0, 400)
        });
        return toMark(ctx.db.get<MarkRow>('SELECT * FROM m_approvals_marks WHERE id = ?', id)!, req.principal);
      }
    );

    const loadMark = (projectId: string, mid: string) => {
      const m = ctx.db.get<MarkRow>('SELECT * FROM m_approvals_marks WHERE id = ? AND project_id = ?', mid, projectId);
      if (!m) throw notFound('Markierung nicht gefunden.');
      return m;
    };
    const ownMark = (m: MarkRow, p: Principal) => m.author_kind === p.kind && m.author_id === p.id;

    r.patch(
      '/marks/:mid',
      { level: 'comment', body: z.object({ text: z.string().trim().min(1).max(4000).optional(), resolved: z.boolean().optional() }) },
      (req) => {
        const m = loadMark(req.projectId, req.params.mid);
        if (req.body.text !== undefined && !ownMark(m, req.principal)) throw forbidden('Nur eigene Markierungen können geändert werden.');
        if (req.body.resolved !== undefined && !isStaff(req.principal) && !ownMark(m, req.principal))
          throw forbidden('Nur VOGELE kann fremde Markierungen erledigen.');
        ctx.db.run(
          'UPDATE m_approvals_marks SET text = ?, resolved = ? WHERE id = ?',
          req.body.text ?? m.text,
          req.body.resolved === undefined ? m.resolved : +req.body.resolved,
          m.id
        );
        return toMark(loadMark(req.projectId, m.id), req.principal);
      }
    );

    r.delete('/marks/:mid', { level: 'comment' }, (req) => {
      const m = loadMark(req.projectId, req.params.mid);
      if (!ownMark(m, req.principal) && req.level !== 'manage') throw forbidden('Nur eigene Markierungen können gelöscht werden.');
      ctx.db.run('DELETE FROM m_approvals_marks WHERE id = ?', m.id);
      return { ok: true };
    });

    // ---- Entscheidung --------------------------------------------------------------------

    r.post(
      '/items/:id/decide',
      {
        level: 'comment',
        body: z.object({
          versionId: z.string(),
          decision: z.enum(['approved', 'changes']),
          comment: z.string().trim().max(5000).default(''),
          /** Name der entscheidenden Person (Pflicht, steht im Protokoll) */
          name: z.string().trim().min(2).max(200),
          /** Bestätigung „Ich bin berechtigt, diese Freigabe zu erteilen“ */
          confirm: z.literal(true)
        })
      },
      (req) => {
        const it = loadItem(req.projectId, req.params.id);
        if (it.archived) throw conflict('Die Freigabe ist archiviert.');
        const cur = latest(it.id);
        if (!cur) throw conflict('Es gibt noch keinen Entwurf.');
        if (cur.id !== req.body.versionId) throw conflict(`Inzwischen gibt es Version ${cur.number}. Bitte die neue Version ansehen.`);
        const b = req.body;
        if (b.decision === 'changes' && !b.comment) {
          const marks = ctx.db.get<{ n: number }>(
            'SELECT COUNT(*) AS n FROM m_approvals_marks WHERE version_id = ? AND resolved = 0',
            cur.id
          )!.n;
          if (!marks) throw badRequest('Bitte beschreiben Sie die gewünschten Änderungen oder markieren Sie sie im Entwurf.');
        }
        const id = newId();
        const now = new Date().toISOString();
        ctx.db.run(
          `INSERT INTO m_approvals_decisions (id, item_id, version_id, version_number, project_id, decision, comment, name, principal_kind, principal_id, ip, user_agent, sha256, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          it.id,
          cur.id,
          cur.number,
          req.projectId,
          b.decision,
          b.comment,
          b.name,
          req.principal.kind,
          req.principal.id,
          req.ip,
          req.userAgent.slice(0, 400),
          cur.sha256,
          now
        );
        touch(it.id, b.decision);
        ctx.audit.log(req, b.decision === 'approved' ? 'approval.approved' : 'approval.changes', {
          id: it.id,
          version: cur.number,
          name: b.name
        });
        ctx.events.emit('approvals.decided', { projectId: req.projectId, itemId: it.id, decision: b.decision, version: cur.number });
        ctx.notify.send({
          projectId: req.projectId,
          type: 'decided',
          actor: req.principal,
          path: `/${it.id}`,
          title: b.decision === 'approved' ? `${it.title} wurde freigegeben` : `${it.title}: Änderungen gewünscht`,
          body: `Version ${cur.number}, von ${b.name}${b.comment ? `\n„${b.comment.slice(0, 600)}“` : ''}`
        });
        return toDecision(ctx.db.get<DecisionRow>('SELECT * FROM m_approvals_decisions WHERE id = ?', id)!, req.principal);
      }
    );

    /** Protokoll als Textdatei (Nachweis für die Akte) */
    r.get('/items/:id/protocol.txt', { level: 'manage' }, (req) => {
      const it = loadItem(req.projectId, req.params.id);
      const ds = ctx.db.all<DecisionRow>('SELECT * FROM m_approvals_decisions WHERE item_id = ? ORDER BY created_at', it.id);
      const lines = [
        `Freigabeprotokoll: ${it.title}`,
        `Erstellt: ${new Date().toISOString()}`,
        '',
        ...ds.flatMap((d) => [
          `${d.created_at}  ${d.decision === 'approved' ? 'FREIGEGEBEN' : 'ÄNDERUNG GEWÜNSCHT'}  Version ${d.version_number}`,
          `  Name: ${d.name} (${d.principal_kind === 'guest' ? 'Kundenzugang' : 'VOGELE-Konto'})`,
          `  Datei SHA-256: ${d.sha256}`,
          `  IP: ${d.ip}  Browser: ${d.user_agent}`,
          ...(d.comment ? [`  Kommentar: ${d.comment.replace(/\n/g, ' ')}`] : []),
          ''
        ])
      ];
      return raw(lines.join('\r\n'), 'text/plain; charset=utf-8', {
        'content-disposition': `attachment; filename="freigabe-${it.id}.txt"`
      });
    });
  },

  onProjectDelete(projectId, ctx) {
    ctx.db.tx(() => {
      for (const t of ['sends', 'marks', 'decisions', 'versions', 'items'])
        ctx.db.run(`DELETE FROM m_approvals_${t} WHERE project_id = ?`, projectId);
    });
  },

  portalSummary({ projectId, since }, ctx) {
    const waiting = ctx.db.all<{ id: string }>(
      `SELECT i.id FROM m_approvals_items i WHERE i.project_id = ? AND i.archived = 0 AND i.status = 'open'
      AND EXISTS (SELECT 1 FROM m_approvals_versions v WHERE v.item_id = i.id)`,
      projectId
    );
    const fresh = ctx.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM m_approvals_versions v JOIN m_approvals_items i ON i.id = v.item_id
      WHERE v.project_id = ? AND i.archived = 0 AND v.created_at > ?`,
      projectId,
      since ?? '1970-01-01'
    )!.n;
    return [
      {
        label: waiting.length === 1 ? 'Entwurf wartet auf Ihre Freigabe' : 'Entwürfe warten auf Ihre Freigabe',
        count: waiting.length,
        path: waiting.length === 1 ? `/${waiting[0].id}` : undefined
      },
      ...(since ? [{ label: fresh === 1 ? 'neue Entwurfsversion' : 'neue Entwurfsversionen', count: fresh }] : [])
    ];
  },

  assistantContext(projectId, ctx) {
    const rows = ctx.db.all<{ title: string; status: string }>(
      'SELECT title, status FROM m_approvals_items WHERE project_id = ? AND archived = 0 ORDER BY updated_at DESC LIMIT 10',
      projectId
    );
    const label = { open: 'offen', approved: 'freigegeben', changes: 'Änderung gewünscht' } as Record<string, string>;
    return rows.length ? 'Freigaben:\n' + rows.map((r) => `- ${r.title}: ${label[r.status]}`).join('\n') : '';
  }
});

/** Prüft die ersten Bytes, damit z. B. kein HTML als „PNG“ durchrutscht. */
export function sniffOk(mime: string, data: Buffer): boolean {
  const h = data.subarray(0, 12);
  switch (mime) {
    case 'application/pdf':
      return h.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'image/png':
      return h[0] === 0x89 && h.subarray(1, 4).toString('latin1') === 'PNG';
    case 'image/jpeg':
      return h[0] === 0xff && h[1] === 0xd8;
    case 'image/webp':
      return h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP';
    default:
      return false;
  }
}
