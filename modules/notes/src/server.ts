/**
 * Modul „Notizen“: Notizen je Projekt (WYSIWYG, gespeichert als bereinigtes HTML), anheftbar,
 * mit Checklisten und Claude-Textentwurf. Alte Notizen (format = 'md') werden beim Lesen umgewandelt.
 *
 * Kunden können Notizen sehen (view), kommentieren gibt es hier nicht; mit `edit`
 * dürfen sie eigene Notizen schreiben. Interne Notizen (internal = 1) sieht nur VOGELE.
 */
import { z } from 'zod';
import { assertFresh, defineServerModule, forbidden, nextStamp, notFound } from '@vw/sdk/server';
import { newId, type Principal } from '@vw/sdk/shared';
import { cleanHtml, isHtml, mdToHtml, textOf } from '@vw/sdk/html';

interface NoteRow {
  id: string;
  project_id: string;
  title: string;
  body: string;
  format: string;
  pinned: number;
  internal: number;
  color: string;
  priority: number;
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_by_name: string;
  updated_at: string;
}

/** Text als HTML, auch bei alten Markdown-Notizen */
const bodyOf = (r: { body: string; format?: string }) => (r.format === 'md' ? mdToHtml(r.body) : r.body);
/** Text aus einer älteren Fassung (kann noch Markdown sein) */
const asHtml = (s: string) => (isHtml(s) ? cleanHtml(s) : mdToHtml(s));

/** Farben wie bei Google Notizen (leer = Standard) */
const NOTE_COLORS = ['', 'rot', 'orange', 'gelb', 'gruen', 'tuerkis', 'blau', 'lila', 'grau'] as const;
const color = z.enum(NOTE_COLORS);
/** Priorität: 0 keine, 1 niedrig, 2 mittel, 3 hoch */
const priority = z.number().int().min(0).max(3);

const toNote = (r: NoteRow) => ({
  id: r.id,
  title: r.title,
  body: bodyOf(r),
  pinned: !!r.pinned,
  internal: !!r.internal,
  color: r.color,
  priority: r.priority,
  createdBy: r.created_by,
  createdByName: r.created_by_name,
  createdAt: r.created_at,
  updatedByName: r.updated_by_name,
  updatedAt: r.updated_at
});

const noteInput = z.object({
  title: z.string().trim().max(200).default(''),
  body: z.string().max(200_000).default(''),
  pinned: z.boolean().default(false),
  internal: z.boolean().default(false),
  color: color.default(''),
  priority: priority.default(0)
});
/** Ändern: alle Felder optional und ohne Standardwerte (sonst würden fehlende Felder überschrieben) */
const noteUpdate = z.object({
  title: z.string().trim().max(200).optional(),
  body: z.string().max(200_000).optional(),
  pinned: z.boolean().optional(),
  internal: z.boolean().optional(),
  color: color.optional(),
  priority: priority.optional(),
  /** Stand, auf dem die Änderung beruht (Schutz gegen Überschreiben) */
  baseUpdatedAt: z.string().optional()
});

const isStaff = (p: Principal) => p.kind === 'user';
/** Was im Verlauf von einer Notiz gespeichert wird */
const snapshot = (n: NoteRow) => ({
  title: n.title,
  body: bodyOf(n),
  pinned: !!n.pinned,
  internal: !!n.internal,
  color: n.color,
  priority: n.priority
});
type Snapshot = ReturnType<typeof snapshot>;
const who = (p: Principal) => p.name || p.email;

export default defineServerModule({
  id: 'notes',
  name: 'Notizen',
  version: '1.0.0',
  description: 'Notizen je Projekt mit Formatierung, Checklisten und Claude-Entwurf.',
  icon: 'note',
  guestLevels: ['view', 'edit'],
  notifications: [{ type: 'guest-note', label: 'Kunde hat eine Notiz angelegt oder geändert' }],
  migrations: [
    {
      id: '001-start',
      sql: `CREATE TABLE m_notes_notes (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0, internal INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL, created_by_name TEXT NOT NULL, created_at TEXT NOT NULL,
      updated_by_name TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX m_notes_notes_project ON m_notes_notes(project_id, pinned, updated_at)`
    },
    {
      id: '002-html',
      sql: `ALTER TABLE m_notes_notes ADD COLUMN format TEXT NOT NULL DEFAULT 'md'`
    },
    {
      id: '003-color-priority',
      sql: `ALTER TABLE m_notes_notes ADD COLUMN color TEXT NOT NULL DEFAULT '';
    ALTER TABLE m_notes_notes ADD COLUMN priority INTEGER NOT NULL DEFAULT 0`
    }
  ],

  routes(r, ctx) {
    const load = (projectId: string, id: string, p: Principal) => {
      const n = ctx.db.get<NoteRow>(`SELECT * FROM m_notes_notes WHERE id = ? AND project_id = ?`, id, projectId);
      if (!n || (n.internal && !isStaff(p))) throw notFound('Notiz nicht gefunden.');
      return n;
    };
    /** Kunden dürfen nur eigene Notizen ändern */
    const mayEdit = (n: NoteRow, p: Principal) => isStaff(p) || n.created_by === p.id;

    r.get('/notes', { level: 'view' }, (req) => {
      const rows = ctx.db.all<NoteRow>(
        `SELECT * FROM m_notes_notes WHERE project_id = ? ${isStaff(req.principal) ? '' : 'AND internal = 0'}
        ORDER BY pinned DESC, priority DESC, updated_at DESC`,
        req.projectId
      );
      return rows.map(toNote);
    });

    r.get('/notes/:id', { level: 'view' }, (req) => toNote(load(req.projectId, req.params.id, req.principal)));

    r.post('/notes', { level: 'edit', body: noteInput }, (req) => {
      const now = new Date().toISOString();
      const id = newId();
      const b = req.body;
      ctx.db.run(
        `INSERT INTO m_notes_notes (id, project_id, title, body, format, pinned, internal, color, priority, created_by, created_by_name, created_at, updated_by_name, updated_at)
        VALUES (?, ?, ?, ?, 'html', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        req.projectId,
        b.title || 'Ohne Titel',
        cleanHtml(b.body),
        +b.pinned,
        isStaff(req.principal) ? +b.internal : 0,
        b.color,
        b.priority,
        req.principal.id,
        who(req.principal),
        now,
        who(req.principal),
        now
      );
      ctx.audit.log(req, 'note.created', { id, title: b.title });
      if (!isStaff(req.principal))
        ctx.notify.send({
          projectId: req.projectId,
          type: 'guest-note',
          actor: req.principal,
          path: `/${id}`,
          groupKey: id,
          title: `${who(req.principal)} hat eine Notiz angelegt: ${b.title || 'Ohne Titel'}`
        });
      const created = load(req.projectId, id, req.principal);
      ctx.history.record({
        projectId: req.projectId,
        kind: 'note',
        entityId: id,
        data: snapshot(created),
        byName: who(req.principal),
        note: 'Angelegt'
      });
      return toNote(created);
    });

    r.put('/notes/:id', { level: 'edit', body: noteUpdate }, (req) => {
      const n = load(req.projectId, req.params.id, req.principal);
      if (!mayEdit(n, req.principal)) throw forbidden('Diese Notiz kann nur VOGELE ändern.');
      const b = req.body;
      assertFresh(b.baseUpdatedAt, { updatedAt: n.updated_at, updatedByName: n.updated_by_name });
      // Ohne neuen Text bleibt das Format; mit neuem Text ist es ab jetzt immer HTML
      ctx.db.run(
        `UPDATE m_notes_notes SET title = COALESCE(?, title), body = COALESCE(?, body), format = CASE WHEN ? IS NULL THEN format ELSE 'html' END,
        pinned = COALESCE(?, pinned), internal = COALESCE(?, internal), color = COALESCE(?, color), priority = COALESCE(?, priority), updated_by_name = ?, updated_at = ? WHERE id = ?`,
        b.title ?? null,
        b.body === undefined ? null : cleanHtml(b.body),
        b.body === undefined ? null : 1,
        b.pinned === undefined ? null : +b.pinned,
        b.internal === undefined || !isStaff(req.principal) ? null : +b.internal,
        b.color ?? null,
        b.priority ?? null,
        who(req.principal),
        nextStamp(n.updated_at),
        n.id
      );
      ctx.audit.log(req, 'note.updated', { id: n.id });
      if (!isStaff(req.principal))
        ctx.notify.send({
          projectId: req.projectId,
          type: 'guest-note',
          actor: req.principal,
          path: `/${n.id}`,
          groupKey: n.id,
          title: `${who(req.principal)} hat die Notiz „${b.title ?? n.title}“ geändert`
        });
      const updated = load(req.projectId, n.id, req.principal);
      ctx.history.record({ projectId: req.projectId, kind: 'note', entityId: n.id, data: snapshot(updated), byName: who(req.principal) });
      return toNote(updated);
    });

    // ---- Verlauf ---------------------------------------------------------------------

    r.get('/notes/:id/history', { level: 'view' }, (req) => {
      const n = load(req.projectId, req.params.id, req.principal);
      return ctx.history.list(req.projectId, 'note', n.id);
    });

    r.get('/notes/:id/history/:rid', { level: 'view' }, (req) => {
      const n = load(req.projectId, req.params.id, req.principal);
      const rev = ctx.history.get<Snapshot>(req.projectId, 'note', n.id, req.params.rid);
      if (!rev) throw notFound('Fassung nicht gefunden.');
      // Kunden sehen nie, dass eine Notiz früher intern war, und keine internen Fassungen
      if (!isStaff(req.principal) && rev.data.internal) throw notFound('Fassung nicht gefunden.');
      return { ...rev, data: { ...rev.data, body: asHtml(rev.data.body) } };
    });

    /** Ältere Fassung wiederherstellen: wird als neue Fassung gespeichert, nichts geht verloren */
    r.post('/notes/:id/restore/:rid', { level: 'edit', body: z.object({ baseUpdatedAt: z.string().optional() }) }, (req) => {
      const n = load(req.projectId, req.params.id, req.principal);
      if (!mayEdit(n, req.principal)) throw forbidden('Diese Notiz kann nur VOGELE ändern.');
      assertFresh(req.body.baseUpdatedAt, { updatedAt: n.updated_at, updatedByName: n.updated_by_name });
      const rev = ctx.history.get<Snapshot>(req.projectId, 'note', n.id, req.params.rid);
      if (!rev || (!isStaff(req.principal) && rev.data.internal)) throw notFound('Fassung nicht gefunden.');
      const d = rev.data;
      ctx.db.run(
        `UPDATE m_notes_notes SET title = ?, body = ?, format = 'html', pinned = ?, internal = ?, color = ?, priority = ?, updated_by_name = ?, updated_at = ? WHERE id = ?`,
        d.title,
        asHtml(d.body),
        +d.pinned,
        isStaff(req.principal) ? +d.internal : n.internal,
        d.color ?? n.color,
        d.priority ?? n.priority,
        who(req.principal),
        nextStamp(n.updated_at),
        n.id
      );
      const restored = load(req.projectId, n.id, req.principal);
      ctx.history.record({
        projectId: req.projectId,
        kind: 'note',
        entityId: n.id,
        data: snapshot(restored),
        byName: who(req.principal),
        note: `Wiederhergestellt (Fassung vom ${new Date(rev.createdAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })})`
      });
      ctx.audit.log(req, 'note.restored', { id: n.id, revision: rev.id });
      return toNote(restored);
    });

    r.delete('/notes/:id', { level: 'edit' }, (req) => {
      const n = load(req.projectId, req.params.id, req.principal);
      if (!mayEdit(n, req.principal)) throw forbidden('Diese Notiz kann nur VOGELE löschen.');
      ctx.db.run('DELETE FROM m_notes_notes WHERE id = ?', n.id);
      ctx.history.drop(req.projectId, 'note', n.id);
      ctx.audit.log(req, 'note.deleted', { id: n.id, title: n.title });
      return { ok: true };
    });

    /** Claude schreibt einen Text nach Anweisung (nur VOGELE, nur wenn Claude an ist) */
    r.post(
      '/draft',
      { level: 'manage', body: z.object({ instruction: z.string().trim().min(3).max(4000), current: z.string().max(50_000).default('') }) },
      async (req) => {
        const text = await ctx.ai.text({
          projectId: req.projectId,
          system:
            'Du schreibst Texte für die Designagentur VOGELE und ihre Kunden. Antworte nur mit dem fertigen Text in Markdown (Überschriften mit #, Listen mit -), ohne Vorrede.',
          prompt: req.body.current
            ? `Bisheriger Text:\n\n${textOf(req.body.current)}\n\nAufgabe: ${req.body.instruction}`
            : req.body.instruction
        });
        ctx.audit.log(req, 'note.draft');
        // Claude antwortet in Markdown, der Editor braucht HTML
        return { text, html: mdToHtml(text) };
      }
    );
  },

  onProjectDelete(projectId, ctx) {
    ctx.db.run('DELETE FROM m_notes_notes WHERE project_id = ?', projectId);
  },

  portalSummary({ projectId, principal, since }, ctx) {
    if (!since) return [];
    const rows = ctx.db.all<{ id: string }>(
      'SELECT id FROM m_notes_notes WHERE project_id = ? AND internal = 0 AND updated_at > ? AND updated_by_name <> ?',
      projectId,
      since,
      principal.name
    );
    return [
      {
        label: rows.length === 1 ? 'neue oder geänderte Notiz' : 'neue oder geänderte Notizen',
        count: rows.length,
        path: rows.length === 1 ? `/${rows[0].id}` : undefined
      }
    ];
  },

  assistantContext(projectId, ctx) {
    const rows = ctx.db.all<NoteRow>(
      'SELECT title, body, format FROM m_notes_notes WHERE project_id = ? ORDER BY pinned DESC, priority DESC, updated_at DESC LIMIT 5',
      projectId
    );
    if (!rows.length) return '';
    return 'Notizen:\n' + rows.map((r) => `- ${r.title}: ${textOf(bodyOf(r)).replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
  }
});
