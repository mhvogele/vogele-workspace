/**
 * Modul „Website“: Sitemap (Seiten und Blöcke als Baum) und Texte zu den Blöcken.
 *
 * Beides liegt in einem Modul, weil Sitemap und Texte dieselben Daten teilen:
 * Die Sitemap legt Seiten und Blöcke an, die Texte hängen an den Blöcken.
 *
 * Rechte
 *  - Struktur (Seiten, Blöcke, Farben, Hintergrund, Reihenfolge): nur `manage` (VOGELE)
 *  - Texte und Anhänge zu Blöcken: ab `edit` (auch Kunden mit Schreibrecht)
 *  - Ansehen, Verlauf lesen, Export: ab `view`
 *
 * Gelöschte Seiten und Blöcke landen im Papierkorb (deleted_at, deleted_batch) und können
 * wiederhergestellt werden. Nach 30 Tagen werden sie endgültig entfernt.
 * Texte haben einen eigenen Stand (`text_updated_at`): Wenn VOGELE eine Seite verschiebt
 * oder einen Block umbenennt, während ein Kunde schreibt, kann der Kunde trotzdem speichern.
 */
import { z } from 'zod';
import {
  assertFresh,
  badRequest,
  conflict,
  defineServerModule,
  forbidden,
  HttpError,
  nextStamp,
  notFound,
  raw,
  sendFile,
  type ModuleContext
} from '@vw/sdk/server';
import { allows, newId, type Principal } from '@vw/sdk/shared';
import { cleanHtml, hasOpenQuestion, textOf, toMarkdown } from './html';

// ---- Typen und Konstanten ----------------------------------------------------------

interface PageRow {
  id: string;
  project_id: string;
  parent_id: string | null;
  section: 'main' | 'footer';
  position: number;
  title: string;
  color: string;
  home: number;
  deleted_at: string | null;
  deleted_batch: string | null;
  updated_at: string;
}
interface BlockRow {
  id: string;
  project_id: string;
  page_id: string;
  position: number;
  label: string;
  color: string;
  html: string;
  text_updated_at: string;
  text_updated_by_name: string;
  deleted_at: string | null;
  deleted_batch: string | null;
}
interface FileRow {
  id: string;
  project_id: string;
  block_id: string | null;
  kind: 'block' | 'bg';
  file_id: string;
  name: string;
  mime: string;
  size: number;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

/** Farbpalette „SB 2026“ plus „Standard“ (leer) */
export const PALETTE = ['#2d3f54', '#004c94', '#3c93fa', '#028183', '#1dbd8e', '#73cc80'];
/** Erlaubte Hintergrundfarben der Sitemap. */
export const BG_PALETTE = ['#232526', '#2d3f54', '#52647a', '#004c94', '#f1efe9', '#ffffff'];
/** Höchstgröße eines Anhangs. */
export const MAX_ATTACHMENT_MB = 25;
/** Erlaubte Dateitypen für Anhänge. */
export const ATTACH_ACCEPT = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
];
const BG_ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];
/** So lange bleiben gelöschte Seiten und Blöcke im Papierkorb. */
export const TRASH_DAYS = 30;
const MAX_PAGES = 500;
const MAX_BLOCKS = 3000;

const color = z
  .string()
  .regex(/^(#[0-9a-fA-F]{6})?$/, 'Ungültige Farbe.')
  .transform((s) => s.toLowerCase());
const title = z.string().trim().min(1, 'Bitte einen Namen eingeben.').max(200);
const id = z.string().min(1).max(40);
const index = z.number().int().min(0).max(100_000).optional();

const op = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('page.add'),
    parentId: id.nullable().default(null),
    section: z.enum(['main', 'footer']).default('main'),
    index,
    title: title.default('Neue Seite')
  }),
  z.object({ op: z.literal('page.move'), id, parentId: id.nullable(), section: z.enum(['main', 'footer']), index }),
  z.object({ op: z.literal('page.update'), id, title: title.optional(), color: color.optional() }),
  z.object({ op: z.literal('page.delete'), id }),
  z.object({ op: z.literal('page.restore'), id }),
  z.object({ op: z.literal('block.add'), pageId: id, index, label: title.default('Neuer Block'), color: color.default('') }),
  z.object({ op: z.literal('block.move'), id, pageId: id, index }),
  z.object({ op: z.literal('block.update'), id, label: title.optional(), color: color.optional() }),
  z.object({ op: z.literal('block.delete'), id }),
  z.object({ op: z.literal('block.restore'), id }),
  z.object({
    op: z.literal('bg'),
    type: z.enum(['room', 'light', 'color', 'image']).optional(),
    color: color.optional(),
    image: z.string().max(40).optional(),
    dim: z.number().min(0).max(0.85).optional(),
    cards: z.enum(['light', 'dark']).optional()
  })
]);
/** Eine Änderung an der Struktur (Seite oder Block anlegen, verschieben, umbenennen …). */
export type Op = z.infer<typeof op>;

/** Hintergrund der Sitemap. */
export interface Background {
  type: 'room' | 'light' | 'color' | 'image';
  color: string;
  image: string;
  dim: number;
  cards: 'light' | 'dark';
}
const DEFAULT_BG: Background = { type: 'room', color: '#2d3f54', image: '', dim: 0.35, cards: 'light' };

const who = (p: Principal) => p.name || p.email;
const isStaff = (p: Principal) => p.kind === 'user';
const fmt = (iso: string) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });

/** Prüft die ersten Bytes einer Datei, damit z. B. kein HTML als „PNG“ durchrutscht. */
export function sniffAttachment(mime: string, data: Buffer): boolean {
  const h = data.subarray(0, 12);
  switch (mime) {
    case 'application/pdf':
      return h.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'image/png':
      return h[0] === 0x89 && h.subarray(1, 4).toString('latin1') === 'PNG';
    case 'image/jpeg':
      return h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff;
    case 'image/gif':
      return h.subarray(0, 4).toString('latin1') === 'GIF8';
    case 'image/webp':
      return h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP';
    // DOCX ist ein ZIP-Archiv, DOC ein OLE-Container
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return h[0] === 0x50 && h[1] === 0x4b && h[2] === 0x03 && h[3] === 0x04;
    case 'application/msword':
      return h.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
    default:
      return false;
  }
}

// ---- Datenzugriff ---------------------------------------------------------------------

/** Alle Lese- und Schreibzugriffe auf die Struktur eines Projekts. */
function store(ctx: ModuleContext) {
  const db = ctx.db;
  const pages = (projectId: string) =>
    db.all<PageRow>('SELECT * FROM m_website_pages WHERE project_id = ? AND deleted_at IS NULL ORDER BY section, position', projectId);
  const blocks = (projectId: string) =>
    db.all<BlockRow>('SELECT * FROM m_website_blocks WHERE project_id = ? AND deleted_at IS NULL ORDER BY page_id, position', projectId);
  const page = (projectId: string, pid: string) =>
    db.get<PageRow>('SELECT * FROM m_website_pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL', pid, projectId);
  const block = (projectId: string, bid: string) => {
    const b = db.get<BlockRow>(
      `SELECT b.* FROM m_website_blocks b JOIN m_website_pages p ON p.id = b.page_id
      WHERE b.id = ? AND b.project_id = ? AND b.deleted_at IS NULL AND p.deleted_at IS NULL`,
      bid,
      projectId
    );
    return b;
  };
  const meta = (projectId: string) =>
    db.get<{ bg: string; updated_at: string }>('SELECT bg, updated_at FROM m_website_meta WHERE project_id = ?', projectId);

  /** Beim ersten Öffnen: leere Startseite anlegen (Blaupause ohne Inhalte) */
  const ensure = (projectId: string) => {
    if (meta(projectId)) return;
    const now = new Date().toISOString();
    db.tx(() => {
      if (meta(projectId)) return;
      db.run('INSERT INTO m_website_meta (project_id, bg, updated_at) VALUES (?, ?, ?)', projectId, JSON.stringify(DEFAULT_BG), now);
      db.run(
        `INSERT INTO m_website_pages (id, project_id, parent_id, section, position, title, color, home, updated_at)
        VALUES (?, ?, NULL, 'main', 0, 'Startseite', '', 1, ?)`,
        newId(),
        projectId,
        now
      );
    });
  };
  const touch = (projectId: string) => {
    const m = meta(projectId);
    const stamp = nextStamp(m?.updated_at);
    db.run('UPDATE m_website_meta SET updated_at = ? WHERE project_id = ?', stamp, projectId);
    return stamp;
  };
  const bg = (projectId: string): Background => {
    try {
      return { ...DEFAULT_BG, ...JSON.parse(meta(projectId)?.bg ?? '{}') };
    } catch {
      return DEFAULT_BG;
    }
  };
  return { pages, blocks, page, block, meta, ensure, touch, bg };
}

// ---- Modul --------------------------------------------------------------------------

export default defineServerModule({
  id: 'website',
  name: 'Website',
  version: '1.0.0',
  description: 'Sitemap per Drag & Drop und Texte zu jedem Block, mit Anhängen, Verlauf und Export.',
  icon: 'sitemap',
  guestLevels: ['view', 'edit'],
  notifications: [{ type: 'guest-text', label: 'Kunde hat einen Website-Text geändert' }],
  migrations: [
    {
      id: '001-start',
      sql: `CREATE TABLE m_website_meta (project_id TEXT PRIMARY KEY, bg TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE m_website_pages (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, section TEXT NOT NULL, position INTEGER NOT NULL,
      title TEXT NOT NULL, color TEXT NOT NULL DEFAULT '', home INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT, deleted_batch TEXT, updated_at TEXT NOT NULL);
    CREATE INDEX m_website_pages_project ON m_website_pages(project_id, deleted_at);
    CREATE TABLE m_website_blocks (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, page_id TEXT NOT NULL, position INTEGER NOT NULL,
      label TEXT NOT NULL, color TEXT NOT NULL DEFAULT '', html TEXT NOT NULL DEFAULT '',
      text_updated_at TEXT NOT NULL, text_updated_by_name TEXT NOT NULL DEFAULT '',
      deleted_at TEXT, deleted_batch TEXT);
    CREATE INDEX m_website_blocks_project ON m_website_blocks(project_id, deleted_at);
    CREATE TABLE m_website_files (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, block_id TEXT, kind TEXT NOT NULL, file_id TEXT NOT NULL,
      name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
      created_by TEXT NOT NULL, created_by_name TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX m_website_files_block ON m_website_files(project_id, block_id)`
    }
  ],

  routes(r, ctx) {
    const s = store(ctx);
    const db = ctx.db;

    /** Alles, was die Oberfläche für Sitemap und Texte braucht */
    const site = (projectId: string, withHtml = true) => {
      s.ensure(projectId);
      const files = db.all<FileRow>('SELECT * FROM m_website_files WHERE project_id = ? ORDER BY created_at', projectId);
      const byBlock = new Map<string, FileRow[]>();
      for (const f of files) if (f.block_id) byBlock.set(f.block_id, [...(byBlock.get(f.block_id) ?? []), f]);
      const pages = s.pages(projectId);
      const live = new Set(pages.map((p) => p.id));
      return {
        rev: s.meta(projectId)!.updated_at,
        bg: s.bg(projectId),
        assets: files.filter((f) => f.kind === 'bg').map((f) => ({ id: f.id, name: f.name })),
        pages: pages.map((p) => ({
          id: p.id,
          parentId: p.parent_id,
          section: p.section,
          position: p.position,
          title: p.title,
          color: p.color,
          home: !!p.home
        })),
        blocks: s
          .blocks(projectId)
          .filter((b) => live.has(b.page_id))
          .map((b) => ({
            id: b.id,
            pageId: b.page_id,
            position: b.position,
            label: b.label,
            color: b.color,
            ...(withHtml ? { html: b.html } : {}),
            empty: !b.html,
            open: hasOpenQuestion(b.html),
            textUpdatedAt: b.text_updated_at,
            textUpdatedByName: b.text_updated_by_name,
            files: (byBlock.get(b.id) ?? []).map((f) => ({
              id: f.id,
              name: f.name,
              mime: f.mime,
              size: f.size,
              createdBy: f.created_by,
              createdByName: f.created_by_name,
              createdAt: f.created_at
            }))
          }))
      };
    };

    r.get('/site', { level: 'view' }, (req) => site(req.projectId));
    /** Nur der Stand – damit die Oberfläche günstig nachsehen kann, ob sich etwas geändert hat */
    r.get('/rev', { level: 'view' }, (req) => {
      s.ensure(req.projectId);
      return { rev: s.meta(req.projectId)!.updated_at };
    });

    // ---- Struktur ändern (nur VOGELE) ------------------------------------------------

    r.post('/ops', { level: 'manage', body: z.object({ ops: z.array(op).min(1).max(50) }) }, (req) => {
      const pid = req.projectId;
      s.ensure(pid);
      const created: string[] = [];
      db.tx(() => {
        for (const o of req.body.ops) created.push(...apply(ctx, pid, o, req.principal));
        s.touch(pid);
      });
      ctx.audit.log(req, 'website.structure', { ops: req.body.ops.map((o) => o.op) });
      return { ...site(pid), created };
    });

    /** Papierkorb: gelöschte Seiten (mit Unterseiten) und einzeln gelöschte Blöcke */
    r.get('/trash', { level: 'manage' }, (req) => {
      const pages = db.all<PageRow & { blocks: number; texts: number }>(
        `SELECT p.*,
          (SELECT COUNT(*) FROM m_website_blocks b WHERE b.deleted_batch = p.deleted_batch) AS blocks,
          (SELECT COUNT(*) FROM m_website_blocks b WHERE b.deleted_batch = p.deleted_batch AND b.html != '') AS texts
        FROM m_website_pages p WHERE p.project_id = ? AND p.deleted_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM m_website_pages q WHERE q.id = p.parent_id AND q.deleted_batch = p.deleted_batch)
        ORDER BY p.deleted_at DESC`,
        req.projectId
      );
      const blocks = db.all<BlockRow & { page_title: string }>(
        `SELECT b.*, p.title AS page_title FROM m_website_blocks b
        JOIN m_website_pages p ON p.id = b.page_id
        WHERE b.project_id = ? AND b.deleted_at IS NOT NULL AND p.deleted_at IS NULL ORDER BY b.deleted_at DESC`,
        req.projectId
      );
      return {
        pages: pages.map((p) => ({ id: p.id, title: p.title, deletedAt: p.deleted_at, blocks: p.blocks, texts: p.texts })),
        blocks: blocks.map((b) => ({ id: b.id, label: b.label, pageTitle: b.page_title, deletedAt: b.deleted_at, hasText: !!b.html }))
      };
    });

    // ---- Texte (ab edit) ---------------------------------------------------------------

    const loadBlock = (projectId: string, bid: string) => {
      const b = s.block(projectId, bid);
      if (!b) throw notFound('Block nicht gefunden.');
      return b;
    };
    /** Block auch im Papierkorb (für Verlauf und Wiederherstellen durch VOGELE) */
    const loadAnyBlock = (projectId: string, bid: string, p: Principal) => {
      if (!isStaff(p)) return loadBlock(projectId, bid);
      const b = db.get<BlockRow>('SELECT * FROM m_website_blocks WHERE id = ? AND project_id = ?', bid, projectId);
      if (!b) throw notFound('Block nicht gefunden.');
      return b;
    };

    r.get('/blocks/:id', { level: 'view' }, (req) => {
      const b = loadBlock(req.projectId, req.params.id);
      return { id: b.id, html: b.html, textUpdatedAt: b.text_updated_at, textUpdatedByName: b.text_updated_by_name };
    });

    r.put(
      '/blocks/:id/text',
      { level: 'edit', body: z.object({ html: z.string().max(400_000), baseUpdatedAt: z.string().optional() }) },
      (req) => {
        const b = loadBlock(req.projectId, req.params.id);
        assertFresh(req.body.baseUpdatedAt, { updatedAt: b.text_updated_at, updatedByName: b.text_updated_by_name });
        const html = cleanHtml(req.body.html);
        if (html.length > 200_000) throw badRequest('Der Text ist zu lang.');
        if (html === b.html) return { id: b.id, html, textUpdatedAt: b.text_updated_at, textUpdatedByName: b.text_updated_by_name };
        const stamp = nextStamp(b.text_updated_at);
        db.run(
          'UPDATE m_website_blocks SET html = ?, text_updated_at = ?, text_updated_by_name = ? WHERE id = ?',
          html,
          stamp,
          who(req.principal),
          b.id
        );
        ctx.history.record({
          projectId: req.projectId,
          kind: 'block',
          entityId: b.id,
          data: { html, label: b.label },
          byName: who(req.principal)
        });
        s.touch(req.projectId);
        ctx.audit.log(req, 'website.text', { block: b.id, label: b.label });
        if (req.principal.kind === 'guest') {
          const page = db.get<{ title: string }>('SELECT title FROM m_website_pages WHERE id = ?', b.page_id);
          ctx.notify.send({
            projectId: req.projectId,
            type: 'guest-text',
            actor: req.principal,
            groupKey: b.id,
            title: `${who(req.principal)} hat „${b.label || 'Text'}“ geändert`,
            body: page ? `Seite: ${page.title}` : ''
          });
        }
        return { id: b.id, html, textUpdatedAt: stamp, textUpdatedByName: who(req.principal) };
      }
    );

    r.get('/blocks/:id/history', { level: 'view' }, (req) => {
      const b = loadAnyBlock(req.projectId, req.params.id, req.principal);
      return ctx.history.list(req.projectId, 'block', b.id);
    });
    r.get('/blocks/:id/history/:rid', { level: 'view' }, (req) => {
      const b = loadAnyBlock(req.projectId, req.params.id, req.principal);
      const rev = ctx.history.get(req.projectId, 'block', b.id, req.params.rid);
      if (!rev) throw notFound('Fassung nicht gefunden.');
      return rev;
    });
    r.post('/blocks/:id/restore/:rid', { level: 'edit', body: z.object({ baseUpdatedAt: z.string().optional() }) }, (req) => {
      const b = loadBlock(req.projectId, req.params.id);
      assertFresh(req.body.baseUpdatedAt, { updatedAt: b.text_updated_at, updatedByName: b.text_updated_by_name });
      const rev = ctx.history.get<{ html: string }>(req.projectId, 'block', b.id, req.params.rid);
      if (!rev) throw notFound('Fassung nicht gefunden.');
      const html = cleanHtml(rev.data.html ?? '');
      const stamp = nextStamp(b.text_updated_at);
      db.run(
        'UPDATE m_website_blocks SET html = ?, text_updated_at = ?, text_updated_by_name = ? WHERE id = ?',
        html,
        stamp,
        who(req.principal),
        b.id
      );
      ctx.history.record({
        projectId: req.projectId,
        kind: 'block',
        entityId: b.id,
        data: { html, label: b.label },
        byName: who(req.principal),
        note: `Wiederhergestellt (Fassung vom ${fmt(rev.createdAt)})`
      });
      s.touch(req.projectId);
      ctx.audit.log(req, 'website.text.restored', { block: b.id, revision: rev.id });
      return { id: b.id, html, textUpdatedAt: stamp, textUpdatedByName: who(req.principal) };
    });

    // ---- Anhänge ---------------------------------------------------------------------

    r.upload('/blocks/:id/files', { level: 'edit', accept: ATTACH_ACCEPT, maxFileMb: MAX_ATTACHMENT_MB, maxFiles: 10 }, (req, files) => {
      const b = loadBlock(req.projectId, req.params.id);
      if (!files.length) throw badRequest('Bitte eine Datei auswählen.');
      const count = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM m_website_files WHERE block_id = ?', b.id)!.n;
      if (count + files.length > 30) throw badRequest('Höchstens 30 Anhänge je Block.');
      for (const f of files) {
        if (f.data.length > MAX_ATTACHMENT_MB * 1024 * 1024)
          throw new HttpError(413, `${f.name} ist zu groß (höchstens ${MAX_ATTACHMENT_MB} MB).`, 'too_large');
        if (!sniffAttachment(f.mime, f.data)) throw badRequest(`${f.name}: Der Dateiinhalt passt nicht zum Dateityp.`);
      }
      const now = new Date().toISOString();
      for (const f of files) {
        const info = ctx.files.save({ projectId: req.projectId, name: f.name, mime: f.mime, data: f.data, createdBy: req.principal.id });
        db.run(
          `INSERT INTO m_website_files (id, project_id, block_id, kind, file_id, name, mime, size, created_by, created_by_name, created_at)
          VALUES (?, ?, ?, 'block', ?, ?, ?, ?, ?, ?, ?)`,
          newId(),
          req.projectId,
          b.id,
          info.id,
          info.name,
          f.mime,
          f.data.length,
          req.principal.id,
          who(req.principal),
          now
        );
      }
      s.touch(req.projectId);
      ctx.audit.log(req, 'website.file.added', { block: b.id, files: files.map((f) => f.name) });
      return site(req.projectId).blocks.find((x) => x.id === b.id);
    });

    const loadFile = (projectId: string, fid: string) => {
      const f = db.get<FileRow>('SELECT * FROM m_website_files WHERE id = ? AND project_id = ?', fid, projectId);
      if (!f) throw notFound('Datei nicht gefunden.');
      if (f.block_id && !s.block(projectId, f.block_id)) throw notFound('Datei nicht gefunden.');
      return f;
    };
    r.get('/files/:fid', { level: 'view' }, (req) => sendFile(loadFile(req.projectId, req.params.fid).file_id, req.query.download !== '1'));
    r.delete('/files/:fid', { level: 'edit' }, (req) => {
      const f = loadFile(req.projectId, req.params.fid);
      if (f.kind === 'bg' && !allows(req.level, 'manage')) throw forbidden();
      if (!isStaff(req.principal) && f.created_by !== req.principal.id)
        throw forbidden('Diesen Anhang kann nur VOGELE oder die Person entfernen, die ihn hochgeladen hat.');
      db.run('DELETE FROM m_website_files WHERE id = ?', f.id);
      ctx.files.remove(f.file_id);
      if (f.kind === 'bg') {
        const bg = s.bg(req.projectId);
        if (bg.image === f.id)
          db.run(
            'UPDATE m_website_meta SET bg = ? WHERE project_id = ?',
            JSON.stringify({ ...bg, image: '', type: 'room' }),
            req.projectId
          );
      }
      s.touch(req.projectId);
      ctx.audit.log(req, 'website.file.removed', { name: f.name });
      return { ok: true };
    });

    /** Hintergrundbild für die Sitemap (nur VOGELE) */
    r.upload('/backgrounds', { level: 'manage', accept: BG_ACCEPT, maxFileMb: 15, maxFiles: 1 }, (req, files) => {
      const f = files[0];
      if (!f || files.length !== 1) throw badRequest('Bitte genau ein Bild hochladen.');
      if (f.data.length > 15 * 1024 * 1024) throw new HttpError(413, 'Das Bild ist zu groß (höchstens 15 MB).', 'too_large');
      if (!sniffAttachment(f.mime, f.data)) throw badRequest('Das ist kein gültiges Bild.');
      s.ensure(req.projectId);
      const info = ctx.files.save({ projectId: req.projectId, name: f.name, mime: f.mime, data: f.data, createdBy: req.principal.id });
      const fid = newId();
      db.run(
        `INSERT INTO m_website_files (id, project_id, block_id, kind, file_id, name, mime, size, created_by, created_by_name, created_at)
        VALUES (?, ?, NULL, 'bg', ?, ?, ?, ?, ?, ?, ?)`,
        fid,
        req.projectId,
        info.id,
        info.name,
        f.mime,
        f.data.length,
        req.principal.id,
        who(req.principal),
        new Date().toISOString()
      );
      db.run(
        'UPDATE m_website_meta SET bg = ? WHERE project_id = ?',
        JSON.stringify({ ...s.bg(req.projectId), type: 'image', image: fid }),
        req.projectId
      );
      s.touch(req.projectId);
      return site(req.projectId);
    });

    // ---- Export -------------------------------------------------------------------------

    // Gleiche Exporte (gleicher Stand, Format, Name) werden wiederverwendet, statt sie neu zu bauen.
    // Das schützt den Speicher, wenn jemand viele Exporte gleichzeitig anstößt.
    const exportCache = new Map<string, ReturnType<typeof raw>>();
    const exportHits = new Map<string, number[]>();
    r.get('/export', { level: 'view' }, (req) => {
      const who = `${req.principal.kind}:${req.principal.id}`;
      const now = Date.now();
      const recent = (exportHits.get(who) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= 20) throw new HttpError(429, 'Zu viele Exporte in kurzer Zeit. Bitte eine Minute warten.', 'rate');
      recent.push(now);
      exportHits.set(who, recent);
      if (exportHits.size > 5000) exportHits.clear();
      s.ensure(req.projectId);
      const cacheKey = `${req.projectId}|${s.meta(req.projectId)!.updated_at}|${req.query.format ?? 'md'}|${req.query.name ?? ''}`;
      const cached = exportCache.get(cacheKey);
      if (cached) return cached;
      const built = buildExport(req);
      // Als Buffer merken: alle Anfragen senden dieselben Bytes, ohne je eine eigene Kopie
      const result = { ...built, body: typeof built.body === 'string' ? Buffer.from(built.body, 'utf8') : built.body };
      exportCache.set(cacheKey, result);
      while (exportCache.size > 6) exportCache.delete(exportCache.keys().next().value!);
      return result;
    });
    const buildExport = (req: { projectId: string; query: Record<string, string | undefined> }): ReturnType<typeof raw> => {
      const format = req.query.format ?? 'md';
      const data = site(req.projectId);
      const ordered = treeOrder(data.pages);
      const blocksOf = (pid: string) => data.blocks.filter((b) => b.pageId === pid).sort((a, b) => a.position - b.position);
      const name = (req.query.name ?? 'website-texte').replace(/[^a-zA-Z0-9äöüÄÖÜß_-]+/g, '-').slice(0, 60) || 'website-texte';
      if (format === 'md') {
        const md = ordered
          .map(({ page, depth }) =>
            [
              `${'#'.repeat(Math.min(depth + 1, 6))} ${page.title}${page.section === 'footer' ? ' (Legal)' : ''}`,
              ...blocksOf(page.id).map((b) => `**${b.label}**\n\n${toMarkdown(b.html ?? '') || '_(noch kein Text)_'}`)
            ].join('\n\n')
          )
          .join('\n\n---\n\n');
        return raw(md + '\n', 'text/markdown; charset=utf-8', { 'content-disposition': `attachment; filename="${name}.md"` });
      }
      if (format === 'doc' || format === 'html') {
        const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const body = ordered
          .map(
            ({
              page,
              depth
            }) => `<section><h1 class="d${Math.min(depth, 3)}">${esc(page.title)}${page.section === 'footer' ? ' <small>(Legal)</small>' : ''}</h1>
          ${blocksOf(page.id)
            .map((b) => `<div class="blk"><p class="lbl">${esc(b.label)}</p>${b.html || '<p class="empty">(noch kein Text)</p>'}</div>`)
            .join('\n')}</section>`
          )
          .join('\n');
        const doc = `<!DOCTYPE html><html lang="de"${format === 'doc' ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"' : ''}><head><meta charset="utf-8"><title>${esc(name)}</title>
<style>body{font-family:Arial,Helvetica,sans-serif;font-size:11pt;color:#1d1e1e;max-width:46em;margin:2em auto;line-height:1.5}
h1{font-size:18pt;margin:1.6em 0 .4em;border-bottom:1px solid #ccc;padding-bottom:.2em}h1.d1{font-size:15pt}h1.d2,h1.d3{font-size:13pt}
h1 small{font-weight:normal;color:#777;font-size:.7em}.blk{margin:0 0 1.2em}.lbl{font-size:8pt;text-transform:uppercase;letter-spacing:.1em;color:#777;margin:0 0 .3em}
h6{font-size:9pt;text-transform:uppercase;letter-spacing:.08em;margin:.6em 0 .2em}h2{font-size:15pt;margin:.3em 0}h3{font-size:12pt}.empty{color:#999;font-style:italic}
@media print{body{margin:0}section{break-inside:auto}h1{break-after:avoid}}</style></head><body>${body}</body></html>`;
        if (format === 'doc')
          return raw(doc, 'application/msword; charset=utf-8', { 'content-disposition': `attachment; filename="${name}.doc"` });
        return raw(doc, 'text/html; charset=utf-8');
      }
      throw badRequest('Unbekanntes Format.');
    };

    // ---- Struktur aus einem anderen Projekt übernehmen (Blaupause) -------------------

    /** Projekte, aus denen die Struktur übernommen werden kann */
    r.get('/blueprints', { level: 'manage' }, (req) => ctx.access.projects(req.principal).filter((x) => x.id !== req.projectId));

    r.post('/copy-structure', { level: 'manage', body: z.object({ fromProjectId: z.string().min(1).max(40) }) }, (req) => {
      const from = req.body.fromProjectId;
      if (from === req.projectId) throw badRequest('Bitte ein anderes Projekt wählen.');
      // Wer kopiert, braucht im Quellprojekt mindestens Leserecht auf die Website
      if (!allows(ctx.access.level(req.principal, from), 'view')) throw notFound('Projekt nicht gefunden.');
      s.ensure(req.projectId);
      const mine = s.pages(req.projectId);
      const myBlocks = s.blocks(req.projectId);
      if (mine.length > 1 || myBlocks.length)
        throw conflict('Dieses Projekt hat schon eine Sitemap. Übernehmen geht nur in ein leeres Projekt.');
      s.ensure(from);
      const srcPages = s.pages(from);
      const srcBlocks = s.blocks(from);
      const map = new Map<string, string>();
      const now = new Date().toISOString();
      const homeHere = mine[0];
      db.tx(() => {
        for (const p of srcPages) map.set(p.id, p.home ? homeHere.id : newId());
        for (const p of srcPages) {
          if (p.home) {
            db.run('UPDATE m_website_pages SET title = ?, color = ? WHERE id = ?', p.title, p.color, homeHere.id);
            continue;
          }
          db.run(
            `INSERT INTO m_website_pages (id, project_id, parent_id, section, position, title, color, home, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
            map.get(p.id),
            req.projectId,
            p.parent_id ? (map.get(p.parent_id) ?? null) : null,
            p.section,
            p.position,
            p.title,
            p.color,
            now
          );
        }
        for (const b of srcBlocks) {
          const pid = map.get(b.page_id);
          if (!pid) continue;
          // Nur Struktur: Name und Farbe, kein Text, keine Anhänge
          db.run(
            `INSERT INTO m_website_blocks (id, project_id, page_id, position, label, color, html, text_updated_at, text_updated_by_name)
            VALUES (?, ?, ?, ?, ?, ?, '', ?, '')`,
            newId(),
            req.projectId,
            pid,
            b.position,
            b.label,
            b.color,
            now
          );
        }
        const bg = s.bg(from);
        db.run(
          'UPDATE m_website_meta SET bg = ? WHERE project_id = ?',
          JSON.stringify({ ...bg, image: '', type: bg.type === 'image' ? 'room' : bg.type }),
          req.projectId
        );
        s.touch(req.projectId);
      });
      ctx.audit.log(req, 'website.copied', { from });
      return site(req.projectId);
    });

    /** Claude schreibt einen Entwurf für einen Block (nur VOGELE, nur wenn Claude an ist) */
    r.post('/blocks/:id/draft', { level: 'manage', body: z.object({ instruction: z.string().trim().min(3).max(4000) }) }, async (req) => {
      const b = loadBlock(req.projectId, req.params.id);
      const page = s.page(req.projectId, b.page_id);
      const text = await ctx.ai.text({
        projectId: req.projectId,
        system:
          'Du schreibst Website-Texte für Kunden der Designagentur VOGELE. Antworte nur mit dem Text als einfaches HTML (p, h2, h3, h6 für Kicker, strong, em, ul/li), ohne Vorrede.',
        prompt: `Seite: ${page?.title ?? ''}\nBlock: ${b.label}\n${b.html ? `Bisheriger Text:\n${b.html}\n` : ''}\nAufgabe: ${req.body.instruction}`
      });
      return { html: cleanHtml(text) };
    });
  },

  maintenance(ctx) {
    // Papierkorb nach 30 Tagen leeren
    const cut = new Date(Date.now() - TRASH_DAYS * 86400_000).toISOString();
    const blocks = ctx.db.all<BlockRow>(`SELECT * FROM m_website_blocks WHERE deleted_at IS NOT NULL AND deleted_at < ?`, cut);
    for (const b of blocks) purgeBlock(ctx, b);
    ctx.db.run('DELETE FROM m_website_pages WHERE deleted_at IS NOT NULL AND deleted_at < ?', cut);
  },

  onProjectDelete(projectId, ctx) {
    for (const t of ['files', 'blocks', 'pages', 'meta']) ctx.db.run(`DELETE FROM m_website_${t} WHERE project_id = ?`, projectId);
  },

  canReadFile(fileId, principal, ctx) {
    if (principal.kind === 'user') return true;
    const f = ctx.db.get<FileRow>('SELECT * FROM m_website_files WHERE file_id = ?', fileId);
    if (!f) return false;
    if (f.kind === 'bg') return true;
    return !!ctx.db.get(
      `SELECT 1 FROM m_website_blocks b JOIN m_website_pages p ON p.id = b.page_id
      WHERE b.id = ? AND b.deleted_at IS NULL AND p.deleted_at IS NULL`,
      f.block_id
    );
  },

  portalSummary({ projectId, principal, since }, ctx) {
    if (!since) return [];
    const n = ctx.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM m_website_blocks WHERE project_id = ? AND deleted_at IS NULL
      AND text_updated_at > ? AND text_updated_by_name <> ?`,
      projectId,
      since,
      principal.name
    )!.n;
    return [{ label: n === 1 ? 'Website-Text wurde überarbeitet' : 'Website-Texte wurden überarbeitet', count: n }];
  },

  assistantContext(projectId, ctx) {
    const pages = ctx.db.all<PageRow>(
      'SELECT * FROM m_website_pages WHERE project_id = ? AND deleted_at IS NULL ORDER BY section, position',
      projectId
    );
    if (!pages.length) return '';
    const blocks = ctx.db.all<BlockRow>(
      'SELECT * FROM m_website_blocks WHERE project_id = ? AND deleted_at IS NULL ORDER BY position',
      projectId
    );
    return (
      'Website (Sitemap mit Blöcken):\n' +
      treeOrder(pages.map((p) => ({ ...p, parentId: p.parent_id })))
        .slice(0, 40)
        .map(
          ({ page, depth }) =>
            `${'  '.repeat(depth)}- ${page.title}: ${blocks
              .filter((b) => b.page_id === page.id)
              .map((b) => `${b.label}${b.html ? ` („${textOf(b.html).replace(/\s+/g, ' ').slice(0, 120)}“)` : ''}`)
              .join(', ')}`
        )
        .join('\n')
    );
  }
});

// ---- Hilfsfunktionen ------------------------------------------------------------------

/**
 * Seiten in Lesereihenfolge: Startseite, dann die Hauptnavigation (oberste Ebene unter der Startseite)
 * mit Unterseiten, zuletzt die rechtlichen Seiten.
 */
export function treeOrder<P extends { id: string; parentId: string | null; section: string; position: number; home?: boolean | number }>(
  pages: P[]
) {
  const out: { page: P; depth: number }[] = [];
  const kids = (pid: string | null, section: string) =>
    pages.filter((p) => p.parentId === pid && p.section === section && !p.home).sort((a, b) => a.position - b.position);
  const walk = (p: P, depth: number, seen: Set<string>) => {
    if (seen.has(p.id) || depth > 60) return;
    seen.add(p.id);
    out.push({ page: p, depth });
    for (const c of kids(p.id, p.section)) walk(c, depth + 1, seen);
  };
  const seen = new Set<string>();
  const home = pages.find((p) => p.home);
  if (home) {
    out.push({ page: home, depth: 0 });
    seen.add(home.id);
    for (const c of kids(home.id, 'main')) walk(c, 1, seen);
  }
  for (const p of kids(null, 'main')) walk(p, home ? 1 : 0, seen);
  for (const p of kids(null, 'footer')) walk(p, 0, seen);
  return out;
}

function purgeBlock(ctx: ModuleContext, b: BlockRow) {
  for (const f of ctx.db.all<FileRow>('SELECT * FROM m_website_files WHERE block_id = ?', b.id)) ctx.files.remove(f.file_id);
  ctx.db.run('DELETE FROM m_website_files WHERE block_id = ?', b.id);
  ctx.db.run('DELETE FROM m_website_blocks WHERE id = ?', b.id);
  ctx.history.drop(b.project_id, 'block', b.id);
}

/** Geschwister neu durchnummerieren und `id` an Stelle `index` setzen */
function reorder(ctx: ModuleContext, table: 'pages' | 'blocks', siblings: { id: string }[], movingId: string, index: number | undefined) {
  const list = siblings.filter((x) => x.id !== movingId).map((x) => x.id);
  if (movingId) list.splice(Math.min(index ?? list.length, list.length), 0, movingId);
  list.forEach((sid, i) => ctx.db.run(`UPDATE m_website_${table} SET position = ? WHERE id = ?`, i, sid));
}

/** Wendet eine Strukturänderung an. Gibt neu angelegte IDs zurück. */
function apply(ctx: ModuleContext, projectId: string, o: Op, p: Principal): string[] {
  const db = ctx.db;
  const s = store(ctx);
  const now = new Date().toISOString();
  const page = (pid: string) => {
    const x = s.page(projectId, pid);
    if (!x) throw notFound('Seite nicht gefunden.');
    return x;
  };
  const block = (bid: string) => {
    const x = s.block(projectId, bid);
    if (!x) throw notFound('Block nicht gefunden.');
    return x;
  };
  const siblingPages = (parentId: string | null, section: string) =>
    db.all<PageRow>(
      `SELECT * FROM m_website_pages WHERE project_id = ? AND deleted_at IS NULL AND home = 0 AND section = ? AND parent_id ${parentId ? '= ?' : 'IS NULL'} ORDER BY position`,
      ...(parentId ? [projectId, section, parentId] : [projectId, section])
    );
  const pageBlocks = (pid: string) =>
    db.all<BlockRow>('SELECT * FROM m_website_blocks WHERE page_id = ? AND deleted_at IS NULL ORDER BY position', pid);
  const descendants = (pid: string): string[] => {
    const out = [pid];
    for (let i = 0; i < out.length; i++) {
      for (const c of db.all<{ id: string }>(
        'SELECT id FROM m_website_pages WHERE parent_id = ? AND project_id = ? AND deleted_at IS NULL',
        out[i],
        projectId
      ))
        out.push(c.id);
    }
    return out;
  };
  /** Elternseite prüfen; Startseite als Eltern heißt: oberste Ebene der Hauptnavigation */
  const resolveParent = (parentId: string | null, section: 'main' | 'footer') => {
    if (!parentId) return null;
    const parent = page(parentId);
    if (parent.home) {
      if (section !== 'main') throw badRequest('Unter der Startseite gibt es nur Seiten der Hauptnavigation.');
      return null;
    }
    if (parent.section !== section) throw badRequest('Eltern- und Unterseite müssen im selben Bereich liegen.');
    return parent.id;
  };

  switch (o.op) {
    case 'page.add': {
      if (
        db.get<{ n: number }>('SELECT COUNT(*) AS n FROM m_website_pages WHERE project_id = ? AND deleted_at IS NULL', projectId)!.n >=
        MAX_PAGES
      )
        throw badRequest(`Höchstens ${MAX_PAGES} Seiten.`);
      const parentId = resolveParent(o.parentId, o.section);
      const nid = newId();
      db.run(
        `INSERT INTO m_website_pages (id, project_id, parent_id, section, position, title, color, home, updated_at) VALUES (?, ?, ?, ?, 99999, ?, '', 0, ?)`,
        nid,
        projectId,
        parentId,
        o.section,
        o.title,
        now
      );
      reorder(ctx, 'pages', siblingPages(parentId, o.section), nid, o.index);
      return [nid];
    }
    case 'page.move': {
      const pg = page(o.id);
      if (pg.home) throw badRequest('Die Startseite bleibt oben.');
      if (o.parentId && descendants(pg.id).includes(o.parentId))
        throw badRequest('Eine Seite kann nicht unter sich selbst oder eine ihrer Unterseiten verschoben werden.');
      const parentId = resolveParent(o.parentId, o.section);
      db.run('UPDATE m_website_pages SET parent_id = ?, section = ?, updated_at = ? WHERE id = ?', parentId, o.section, now, pg.id);
      // Unterseiten wandern mit in den neuen Bereich
      for (const d of descendants(pg.id)) db.run('UPDATE m_website_pages SET section = ? WHERE id = ?', o.section, d);
      reorder(ctx, 'pages', siblingPages(parentId, o.section), pg.id, o.index);
      if (pg.parent_id !== parentId || pg.section !== o.section) reorder(ctx, 'pages', siblingPages(pg.parent_id, pg.section), '', 0);
      return [];
    }
    case 'page.update': {
      const pg = page(o.id);
      if (o.color !== undefined && o.color && !PALETTE.includes(o.color)) throw badRequest('Bitte eine Farbe aus der Palette wählen.');
      db.run(
        'UPDATE m_website_pages SET title = COALESCE(?, title), color = COALESCE(?, color), updated_at = ? WHERE id = ?',
        o.title ?? null,
        o.color ?? null,
        now,
        pg.id
      );
      return [];
    }
    case 'page.delete': {
      const pg = page(o.id);
      if (pg.home) throw badRequest('Die Startseite kann nicht gelöscht werden.');
      const batch = newId();
      for (const d of descendants(pg.id)) {
        db.run('UPDATE m_website_pages SET deleted_at = ?, deleted_batch = ? WHERE id = ?', now, batch, d);
        db.run('UPDATE m_website_blocks SET deleted_at = ?, deleted_batch = ? WHERE page_id = ? AND deleted_at IS NULL', now, batch, d);
      }
      reorder(ctx, 'pages', siblingPages(pg.parent_id, pg.section), '', 0);
      return [];
    }
    case 'page.restore': {
      const pg = db.get<PageRow>(
        'SELECT * FROM m_website_pages WHERE id = ? AND project_id = ? AND deleted_at IS NOT NULL',
        o.id,
        projectId
      );
      if (!pg) throw notFound('Seite nicht im Papierkorb.');
      db.run(
        'UPDATE m_website_pages SET deleted_at = NULL, deleted_batch = NULL WHERE deleted_batch = ? AND project_id = ?',
        pg.deleted_batch,
        projectId
      );
      db.run(
        'UPDATE m_website_blocks SET deleted_at = NULL, deleted_batch = NULL WHERE deleted_batch = ? AND project_id = ?',
        pg.deleted_batch,
        projectId
      );
      // Elternseite inzwischen weg? Dann auf die oberste Ebene
      if (pg.parent_id && !s.page(projectId, pg.parent_id)) db.run('UPDATE m_website_pages SET parent_id = NULL WHERE id = ?', pg.id);
      const fresh = page(pg.id);
      reorder(ctx, 'pages', siblingPages(fresh.parent_id, fresh.section), fresh.id, undefined);
      return [];
    }
    case 'block.add': {
      page(o.pageId);
      if (
        db.get<{ n: number }>('SELECT COUNT(*) AS n FROM m_website_blocks WHERE project_id = ? AND deleted_at IS NULL', projectId)!.n >=
        MAX_BLOCKS
      )
        throw badRequest(`Höchstens ${MAX_BLOCKS} Blöcke.`);
      if (o.color && !PALETTE.includes(o.color)) throw badRequest('Bitte eine Farbe aus der Palette wählen.');
      const nid = newId();
      db.run(
        `INSERT INTO m_website_blocks (id, project_id, page_id, position, label, color, html, text_updated_at, text_updated_by_name)
        VALUES (?, ?, ?, 99999, ?, ?, '', ?, ?)`,
        nid,
        projectId,
        o.pageId,
        o.label,
        o.color,
        now,
        who(p)
      );
      reorder(ctx, 'blocks', pageBlocks(o.pageId), nid, o.index);
      return [nid];
    }
    case 'block.move': {
      const b = block(o.id);
      page(o.pageId);
      db.run('UPDATE m_website_blocks SET page_id = ? WHERE id = ?', o.pageId, b.id);
      reorder(ctx, 'blocks', pageBlocks(o.pageId), b.id, o.index);
      if (b.page_id !== o.pageId) reorder(ctx, 'blocks', pageBlocks(b.page_id), '', 0);
      return [];
    }
    case 'block.update': {
      const b = block(o.id);
      if (o.color !== undefined && o.color && !PALETTE.includes(o.color)) throw badRequest('Bitte eine Farbe aus der Palette wählen.');
      db.run(
        'UPDATE m_website_blocks SET label = COALESCE(?, label), color = COALESCE(?, color) WHERE id = ?',
        o.label ?? null,
        o.color ?? null,
        b.id
      );
      return [];
    }
    case 'block.delete': {
      const b = block(o.id);
      db.run('UPDATE m_website_blocks SET deleted_at = ?, deleted_batch = ? WHERE id = ?', now, newId(), b.id);
      reorder(ctx, 'blocks', pageBlocks(b.page_id), '', 0);
      return [];
    }
    case 'block.restore': {
      const b = db.get<BlockRow>(
        'SELECT * FROM m_website_blocks WHERE id = ? AND project_id = ? AND deleted_at IS NOT NULL',
        o.id,
        projectId
      );
      if (!b) throw notFound('Block nicht im Papierkorb.');
      if (!s.page(projectId, b.page_id)) throw conflict('Die Seite dieses Blocks ist gelöscht. Bitte zuerst die Seite wiederherstellen.');
      db.run('UPDATE m_website_blocks SET deleted_at = NULL, deleted_batch = NULL WHERE id = ?', b.id);
      reorder(ctx, 'blocks', pageBlocks(b.page_id), b.id, undefined);
      return [];
    }
    case 'bg': {
      const cur = s.bg(projectId);
      const next: Background = { ...cur };
      if (o.type) next.type = o.type;
      if (o.color) next.color = o.color;
      if (o.dim !== undefined) next.dim = o.dim;
      if (o.cards) next.cards = o.cards;
      if (o.image !== undefined) {
        if (o.image && !db.get(`SELECT 1 FROM m_website_files WHERE id = ? AND project_id = ? AND kind = 'bg'`, o.image, projectId))
          throw notFound('Bild nicht gefunden.');
        next.image = o.image;
      }
      if (next.type === 'image' && !next.image) throw badRequest('Bitte zuerst ein Bild hochladen.');
      db.run('UPDATE m_website_meta SET bg = ? WHERE project_id = ?', JSON.stringify(next), projectId);
      return [];
    }
  }
}
