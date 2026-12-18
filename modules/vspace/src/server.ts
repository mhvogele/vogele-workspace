/**
 * Modul „V-SPACE“: Präsentationen im 3D-Präsentationsraum von VOGELE.
 *
 * Das Framework liegt eingefroren unter assets/framework und wird nie verändert.
 * Der Workspace speichert nur den Inhalt (CONFIG + Bilder) und baut beim Ausliefern
 * index.html = Framework mit eingesetztem CONFIG-Block.
 *
 *  - Vorschau im Workspace: /api/p/<projekt>/m/vspace/decks/<id>/view/
 *  - Kundenlink: /api/public/m/vspace/s/<token>/ (optional Ablaufdatum)
 *  - Export als ZIP-Ordner jjjj-mm-thema/ für den Kundenraum (inkl. meta.json)
 *  - Claude erstellt auf Wunsch einen Stationen-Entwurf aus einem Briefing
 */
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  assertFresh,
  badRequest,
  defineServerModule,
  HttpError,
  nextStamp,
  notFound,
  raw,
  secureToken,
  type ModuleContext
} from '@vw/sdk/server';
import { newId, type Principal } from '@vw/sdk/shared';
import { contentType, loadFramework, type Framework } from './framework';
import { deckInput, renderHtml, slugify, stationImage, toConfig, toMeta, type DeckInput, type Station } from './config';
import { zip } from './zip';

interface DeckRow {
  id: string;
  project_id: string;
  data: string;
  visible: number;
  share_token: string | null;
  share_expires_at: string | null;
  created_by_name: string;
  created_at: string;
  updated_by_name: string;
  updated_at: string;
}
interface ImageRow {
  id: string;
  deck_id: string;
  project_id: string;
  file_id: string;
  name: string;
  original_name: string;
  created_at: string;
}

const who = (p: Principal) => p.name || p.email;
const isStaff = (p: Principal) => p.kind === 'user';
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Framework einmal je Prozess laden (und prüfen) */
const cache = new Map<string, Framework>();
/** Framework einmal laden und zwischenspeichern. */
export function framework(ctx: Pick<ModuleContext, 'assetsDir'>): Framework {
  let fw = cache.get(ctx.assetsDir);
  if (!fw) {
    fw = loadFramework(ctx.assetsDir);
    cache.set(ctx.assetsDir, fw);
  }
  return fw;
}

/** Startinhalt einer neuen Präsentation */
export function starterDeck(input: { title: string; clientName: string; contact: string; datum?: string }): DeckInput {
  return {
    title: input.title,
    clientName: input.clientName,
    anlass: 'Konzeptpräsentation',
    datum: input.datum ?? new Date().toISOString().slice(0, 10),
    duration: 'ca. 10 Minuten',
    contact: input.contact,
    feedbackTo: 'info@vogele.io',
    logo: '',
    stations: [
      {
        type: 'welcome',
        title: 'Willkommen',
        headline: 'Willkommen im V-SPACE',
        text: 'Auf den folgenden Stationen nehmen wir Sie mit durch unsere Gedanken &amp; Ideen – <b>ganz in Ruhe, Schritt für Schritt.</b>'
      },
      {
        type: 'cx',
        layout: 'text',
        title: 'Ausgangspunkt',
        kicker: 'Ausgangspunkt',
        headline: 'Überschrift der Folie',
        lead: 'Ein Einleitungssatz.',
        body: ['Erster Absatz.', 'Zweiter Absatz.']
      },
      {
        type: 'outro',
        title: 'Nächste Schritte',
        kicker: 'Wie es weitergeht',
        headline: "Was uns verbindet?<br><span class='lt'>Kreation.</span>",
        text: 'Wie es nach der Präsentation weitergeht.'
      }
    ]
  };
}

export default defineServerModule({
  id: 'vspace',
  name: 'V-SPACE',
  version: '1.0.0',
  description: 'Präsentationen im V-SPACE erstellen, mit Claude entwerfen, per Link teilen und für den Kundenraum exportieren.',
  icon: 'present',
  guestLevels: ['view'],
  migrations: [
    {
      id: '001-start',
      sql: `CREATE TABLE m_vspace_decks (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, data TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 0,
      share_token TEXT UNIQUE, share_expires_at TEXT,
      created_by_name TEXT NOT NULL, created_at TEXT NOT NULL, updated_by_name TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX m_vspace_decks_project ON m_vspace_decks(project_id, updated_at);
    CREATE TABLE m_vspace_images (
      id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES m_vspace_decks(id) ON DELETE CASCADE, project_id TEXT NOT NULL,
      file_id TEXT NOT NULL, name TEXT NOT NULL, original_name TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(deck_id, name))`
    },
    {
      id: '002-shared-at',
      sql: 'ALTER TABLE m_vspace_decks ADD COLUMN shared_at TEXT'
    }
  ],
  notifications: [{ type: 'shared', label: 'Präsentation für Kunden freigeschaltet' }],

  routes(r, ctx) {
    const fw = () => framework(ctx);
    const load = (projectId: string, id: string, p: Principal) => {
      const d = ctx.db.get<DeckRow>('SELECT * FROM m_vspace_decks WHERE id = ? AND project_id = ?', id, projectId);
      // Kunden sehen nur Präsentationen, die für sie sichtbar geschaltet sind
      if (!d || (!isStaff(p) && !d.visible)) throw notFound('Präsentation nicht gefunden.');
      return d;
    };
    const images = (deckId: string) => ctx.db.all<ImageRow>('SELECT * FROM m_vspace_images WHERE deck_id = ? ORDER BY created_at', deckId);
    const toDeck = (d: DeckRow, p: Principal) => {
      const data = JSON.parse(d.data) as DeckInput;
      const base = `/api/p/${d.project_id}/m/vspace/decks/${d.id}`;
      return {
        id: d.id,
        ...data,
        visible: !!d.visible,
        createdByName: d.created_by_name,
        createdAt: d.created_at,
        updatedByName: d.updated_by_name,
        updatedAt: d.updated_at,
        viewUrl: `${base}/view/`,
        images: images(d.id).map((i) => ({ id: i.id, path: `img/${i.name}`, name: i.original_name, url: `${base}/view/img/${i.name}` })),
        ...(isStaff(p)
          ? {
              shareUrl: d.share_token ? `${ctx.publicUrl}/api/public/m/vspace/s/${d.share_token}/` : null,
              shareExpiresAt: d.share_expires_at,
              exportUrl: `${base}/export.zip`
            }
          : {})
      };
    };
    const save = (d: DeckRow, data: DeckInput, p: Principal, note?: string) => {
      if (!fw().team.some((t) => t.key === data.contact)) throw badRequest('Unbekannter Ansprechpartner.');
      const known = new Set(images(d.id).map((i) => `img/${i.name}`));
      for (const s of data.stations) {
        const img = stationImage(s);
        if (img && !known.has(img) && img !== 'img/platzhalter.jpg') throw badRequest(`Bild ${img} gibt es in dieser Präsentation nicht.`);
      }
      ctx.db.run(
        'UPDATE m_vspace_decks SET data = ?, updated_by_name = ?, updated_at = ? WHERE id = ?',
        JSON.stringify(data),
        who(p),
        nextStamp(d.updated_at),
        d.id
      );
      ctx.history.record({ projectId: d.project_id, kind: 'deck', entityId: d.id, data, byName: who(p), note });
    };

    r.get('/info', { level: 'view' }, () => ({
      framework: { version: fw().version, commit: fw().commit },
      team: fw().team.map(({ key, name, role }) => ({ key, name, role }))
    }));

    r.get('/decks', { level: 'view' }, (req) =>
      ctx.db
        .all<DeckRow>(
          `SELECT * FROM m_vspace_decks WHERE project_id = ? ${isStaff(req.principal) ? '' : 'AND visible = 1'} ORDER BY updated_at DESC`,
          req.projectId
        )
        .map((d) => toDeck(d, req.principal))
    );

    r.get('/decks/:id', { level: 'view' }, (req) => toDeck(load(req.projectId, req.params.id, req.principal), req.principal));

    r.post(
      '/decks',
      {
        level: 'manage',
        body: z.object({
          title: z.string().trim().min(1).max(200),
          clientName: z.string().trim().min(1).max(120),
          contact: z.string().optional()
        })
      },
      (req) => {
        const contact =
          req.body.contact && fw().team.some((t) => t.key === req.body.contact) ? req.body.contact : (fw().team[0]?.key ?? 'mv');
        const id = newId();
        const now = new Date().toISOString();
        const data = starterDeck({ title: req.body.title, clientName: req.body.clientName, contact });
        ctx.db.run(
          `INSERT INTO m_vspace_decks (id, project_id, data, created_by_name, created_at, updated_by_name, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          id,
          req.projectId,
          JSON.stringify(data),
          who(req.principal),
          now,
          who(req.principal),
          now
        );
        ctx.audit.log(req, 'vspace.created', { id, title: data.title });
        ctx.history.record({ projectId: req.projectId, kind: 'deck', entityId: id, data, byName: who(req.principal), note: 'Angelegt' });
        return toDeck(load(req.projectId, id, req.principal), req.principal);
      }
    );

    r.put('/decks/:id', { level: 'manage', body: deckInput.and(z.object({ baseUpdatedAt: z.string().optional() })) }, (req) => {
      const d = load(req.projectId, req.params.id, req.principal);
      const { baseUpdatedAt, ...data } = req.body;
      assertFresh(baseUpdatedAt, { updatedAt: d.updated_at, updatedByName: d.updated_by_name });
      save(d, data as DeckInput, req.principal);
      ctx.audit.log(req, 'vspace.updated', { id: d.id });
      return toDeck(load(req.projectId, d.id, req.principal), req.principal);
    });

    r.get('/decks/:id/history', { level: 'manage' }, (req) =>
      ctx.history.list(req.projectId, 'deck', load(req.projectId, req.params.id, req.principal).id)
    );
    r.get('/decks/:id/history/:rid', { level: 'manage' }, (req) => {
      const rev = ctx.history.get<DeckInput>(req.projectId, 'deck', load(req.projectId, req.params.id, req.principal).id, req.params.rid);
      if (!rev) throw notFound('Fassung nicht gefunden.');
      return rev;
    });
    r.post('/decks/:id/restore/:rid', { level: 'manage', body: z.object({ baseUpdatedAt: z.string().optional() }) }, (req) => {
      const d = load(req.projectId, req.params.id, req.principal);
      assertFresh(req.body.baseUpdatedAt, { updatedAt: d.updated_at, updatedByName: d.updated_by_name });
      const rev = ctx.history.get<DeckInput>(req.projectId, 'deck', d.id, req.params.rid);
      if (!rev) throw notFound('Fassung nicht gefunden.');
      // Erneut prüfen (z. B. ob verwendete Bilder noch da sind)
      save(d, deckInput.parse(rev.data), req.principal, 'Wiederhergestellt');
      ctx.audit.log(req, 'vspace.restored', { id: d.id, revision: rev.id });
      return toDeck(load(req.projectId, d.id, req.principal), req.principal);
    });

    r.post('/decks/:id/duplicate', { level: 'manage' }, (req) => {
      const d = load(req.projectId, req.params.id, req.principal);
      const data = JSON.parse(d.data) as DeckInput;
      data.title = `${data.title} (Kopie)`.slice(0, 200);
      const id = newId();
      const now = new Date().toISOString();
      ctx.db.tx(() => {
        ctx.db.run(
          `INSERT INTO m_vspace_decks (id, project_id, data, created_by_name, created_at, updated_by_name, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          id,
          req.projectId,
          JSON.stringify(data),
          who(req.principal),
          now,
          who(req.principal),
          now
        );
        for (const img of images(d.id)) {
          const copy = ctx.files.save({
            projectId: req.projectId,
            name: img.original_name,
            mime: ctx.files.info(img.file_id)!.mime,
            data: ctx.files.read(img.file_id),
            createdBy: req.principal.id
          });
          ctx.db.run(
            'INSERT INTO m_vspace_images (id, deck_id, project_id, file_id, name, original_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            newId(),
            id,
            req.projectId,
            copy.id,
            img.name,
            img.original_name,
            now
          );
        }
      });
      ctx.audit.log(req, 'vspace.duplicated', { from: d.id, id });
      ctx.history.record({
        projectId: req.projectId,
        kind: 'deck',
        entityId: id,
        data,
        byName: who(req.principal),
        note: 'Kopie angelegt'
      });
      return toDeck(load(req.projectId, id, req.principal), req.principal);
    });

    r.delete('/decks/:id', { level: 'manage' }, (req) => {
      const d = load(req.projectId, req.params.id, req.principal);
      const imgs = images(d.id);
      ctx.db.run('DELETE FROM m_vspace_decks WHERE id = ?', d.id);
      ctx.history.drop(req.projectId, 'deck', d.id);
      for (const i of imgs) ctx.files.remove(i.file_id);
      ctx.audit.log(req, 'vspace.deleted', { id: d.id });
      return { ok: true };
    });

    /** Bild hochladen (JPG, PNG, WebP; empfohlen max. 1600 px breit) */
    r.upload('/decks/:id/images', { level: 'manage', accept: IMAGE_TYPES, maxFileMb: 8, maxFiles: 20 }, (req, files) => {
      const d = load(req.projectId, req.params.id, req.principal);
      if (!files.length) throw badRequest('Bitte ein Bild auswählen.');
      const out = [];
      for (const f of files) {
        if (f.data.length > 8 * 1024 * 1024) throw badRequest(`${f.name} ist größer als 8 MB. Bitte auf max. 1600 px Breite verkleinern.`);
        if (!looksLikeImage(f.mime, f.data)) throw badRequest(`${f.name} ist kein gültiges Bild.`);
        const info = ctx.files.save({ projectId: req.projectId, name: f.name, mime: f.mime, data: f.data, createdBy: req.principal.id });
        const name = `${newId().slice(0, 10)}.${EXT[f.mime]}`;
        ctx.db.run(
          'INSERT INTO m_vspace_images (id, deck_id, project_id, file_id, name, original_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          newId(),
          d.id,
          req.projectId,
          info.id,
          name,
          f.name,
          new Date().toISOString()
        );
        out.push({ path: `img/${name}`, name: f.name });
      }
      ctx.audit.log(req, 'vspace.images', { id: d.id, count: files.length });
      return out;
    });

    r.delete('/decks/:id/images/:iid', { level: 'manage' }, (req) => {
      const d = load(req.projectId, req.params.id, req.principal);
      const img = ctx.db.get<ImageRow>('SELECT * FROM m_vspace_images WHERE id = ? AND deck_id = ?', req.params.iid, d.id);
      if (!img) throw notFound('Bild nicht gefunden.');
      const data = JSON.parse(d.data) as DeckInput;
      if (data.stations.some((s) => stationImage(s) === `img/${img.name}`))
        throw badRequest('Das Bild wird noch in einer Station verwendet.');
      ctx.db.run('DELETE FROM m_vspace_images WHERE id = ?', img.id);
      ctx.files.remove(img.file_id);
      return { ok: true };
    });

    /** Für Kunden sichtbar schalten und öffentlichen Link verwalten */
    r.post(
      '/decks/:id/share',
      {
        level: 'manage',
        body: z.object({
          visible: z.boolean().optional(),
          link: z.enum(['keep', 'create', 'renew', 'remove']).default('keep'),
          expiresAt: z.string().datetime().nullable().optional()
        })
      },
      (req) => {
        const d = load(req.projectId, req.params.id, req.principal);
        const b = req.body;
        let token = d.share_token;
        if (b.link === 'create' && !token) token = secureToken();
        if (b.link === 'renew') token = secureToken();
        if (b.link === 'remove') token = null;
        const nowVisible = b.visible === true && !d.visible;
        ctx.db.run(
          'UPDATE m_vspace_decks SET visible = ?, share_token = ?, share_expires_at = ?, shared_at = CASE WHEN ? THEN ? ELSE shared_at END WHERE id = ?',
          b.visible === undefined ? d.visible : +b.visible,
          token,
          b.expiresAt === undefined ? d.share_expires_at : b.expiresAt,
          +nowVisible,
          new Date().toISOString(),
          d.id
        );
        if (nowVisible) {
          const title = (JSON.parse(d.data) as { title?: string }).title || 'Präsentation';
          ctx.notify.send({
            projectId: req.projectId,
            type: 'shared',
            actor: req.principal,
            path: `/${d.id}`,
            groupKey: d.id,
            clients: true,
            title: `Neue Präsentation: ${title}`,
            body: `freigeschaltet von ${who(req.principal)}`
          });
        }
        ctx.audit.log(req, 'vspace.shared', { id: d.id, visible: b.visible, link: b.link });
        return toDeck(load(req.projectId, d.id, req.principal), req.principal);
      }
    );

    // ---- Ausliefern ------------------------------------------------------------------------

    r.get('/decks/:id/view', { level: 'view' }, (req) =>
      raw('', 'text/plain', { location: `/api/p/${req.projectId}/m/vspace/decks/${req.params.id}/view/` }, 302)
    );
    r.get('/decks/:id/view/', { level: 'view' }, (req) => renderDeck(ctx, load(req.projectId, req.params.id, req.principal)));
    r.get('/decks/:id/view/*', { level: 'view' }, (req) => asset(ctx, load(req.projectId, req.params.id, req.principal), req.params['*']));

    r.get('/decks/:id/export.zip', { level: 'manage' }, (req) => {
      const d = load(req.projectId, req.params.id, req.principal);
      const data = JSON.parse(d.data) as DeckInput;
      const folder = `${data.datum.slice(0, 7)}-${slugify(data.title)}`;
      const config = toConfig(data, d.id.slice(0, 6));
      const contact = fw().team.find((t) => t.key === data.contact);
      const used = new Set(
        data.stations.flatMap((s) => {
          const img = stationImage(s);
          return img ? [img] : [];
        })
      );
      const entries = [
        { name: `${folder}/index.html`, data: renderHtml(fw().before, fw().after, config) },
        { name: `${folder}/meta.json`, data: JSON.stringify(toMeta(data, contact?.name ?? '', fw().version, config.id), null, 2) + '\n' },
        ...[...fw().files.entries()]
          .filter(([rel]) => !rel.startsWith('img/') || rel.startsWith('img/team/') || used.has(rel))
          .map(([rel, full]) => ({ name: `${folder}/${rel}`, data: readFileSync(full) })),
        ...images(d.id)
          .filter((i) => used.has(`img/${i.name}`))
          .map((i) => ({ name: `${folder}/img/${i.name}`, data: ctx.files.read(i.file_id) }))
      ];
      ctx.audit.log(req, 'vspace.exported', { id: d.id, folder });
      return raw(zip(entries), 'application/zip', { 'content-disposition': `attachment; filename="${folder}.zip"` });
    });

    // ---- Claude ----------------------------------------------------------------------------

    r.post(
      '/decks/:id/draft',
      {
        level: 'manage',
        body: z.object({ briefing: z.string().trim().min(10).max(20000), slides: z.number().int().min(2).max(12).default(5) })
      },
      async (req) => {
        const d = load(req.projectId, req.params.id, req.principal);
        const data = JSON.parse(d.data) as DeckInput;
        const res = await ctx.ai.json({
          projectId: req.projectId,
          maxTokens: 16000,
          system: [
            'Du schreibst Präsentationen für den V-SPACE der Designagentur VOGELE: ruhige, hochwertige Stationen, Sie-Form, kurze Sätze.',
            "Erlaubte Auszeichnung in Texten: <b>fett</b>, <em>kursiv</em>, <span class='l'>light</span>, <br>. Sonst kein HTML.",
            'Jede Inhaltsfolie: kurzer Titel (1–2 Wörter, erscheint in der Navigation), Kicker, Headline, Lead-Satz, 1–3 Absätze.',
            'layout "split" nur, wenn ein Bild sinnvoll ist (das Bild wählt VOGELE später). formula nur für eine prägnante Kernaussage.'
          ].join('\n'),
          prompt: `Kunde: ${data.clientName}\nProjekt: ${data.title}\nAnlass: ${data.anlass}\nAnzahl Inhaltsfolien: ${req.body.slides}\n\nBriefing:\n${req.body.briefing}`,
          schema: z.object({
            welcome: z.object({ headline: z.string(), text: z.string() }),
            slides: z.array(
              z.object({
                layout: z.enum(['text', 'split']),
                title: z.string(),
                kicker: z.string(),
                headline: z.string(),
                lead: z.string(),
                body: z.array(z.string()),
                formula: z.string()
              })
            ),
            outro: z.object({ headline: z.string(), text: z.string() })
          })
        });
        const stations: Station[] = [
          { type: 'welcome', title: 'Willkommen', headline: res.welcome.headline, text: res.welcome.text },
          ...res.slides.map((s): Station => ({
            type: 'cx',
            layout: s.layout,
            title: s.title,
            kicker: s.kicker,
            headline: s.headline,
            lead: s.lead,
            body: s.body,
            ...(s.formula ? { formula: s.formula } : {}),
            ...(s.layout === 'split' ? { image: 'img/platzhalter.jpg' } : {})
          })),
          { type: 'outro', title: 'Nächste Schritte', kicker: 'Wie es weitergeht', headline: res.outro.headline, text: res.outro.text }
        ];
        ctx.audit.log(req, 'vspace.draft', { id: d.id });
        // Nicht speichern: Die Oberfläche zeigt den Entwurf, VOGELE übernimmt ihn bewusst.
        return { stations };
      }
    );
  },

  publicRoutes(r, ctx) {
    const byToken = (token: string) => {
      const d = ctx.db.get<DeckRow>('SELECT * FROM m_vspace_decks WHERE share_token = ?', token);
      if (!d) throw notFound('Diese Präsentation ist nicht (mehr) verfügbar.');
      if (d.share_expires_at && d.share_expires_at < new Date().toISOString()) throw new HttpError(410, 'Dieser Link ist abgelaufen.');
      return d;
    };
    r.get('/s/:token', (req) => raw('', 'text/plain', { location: `/api/public/m/vspace/s/${req.params.token}/` }, 302));
    r.get('/s/:token/', (req) => renderDeck(ctx, byToken(req.params.token)));
    r.get('/s/:token/*', (req) => asset(ctx, byToken(req.params.token), req.params['*']));
  },

  onProjectDelete(projectId, ctx) {
    ctx.db.run('DELETE FROM m_vspace_images WHERE project_id = ?', projectId);
    ctx.db.run('DELETE FROM m_vspace_decks WHERE project_id = ?', projectId);
  },

  /** Bilder nicht freigeschalteter Präsentationen sieht nur VOGELE. */
  canReadFile(fileId, principal, ctx) {
    if (principal.kind === 'user') return true;
    return !!ctx.db.get(
      `SELECT 1 FROM m_vspace_images i JOIN m_vspace_decks d ON d.id = i.deck_id WHERE i.file_id = ? AND d.visible = 1`,
      fileId
    );
  },

  portalSummary({ projectId, since }, ctx) {
    const rows = ctx.db.all<{ id: string }>(
      "SELECT id FROM m_vspace_decks WHERE project_id = ? AND visible = 1 AND MAX(updated_at, COALESCE(shared_at, '')) > ?",
      projectId,
      since ?? '1970-01-01'
    );
    return [
      {
        label: since
          ? rows.length === 1
            ? 'neue oder geänderte Präsentation'
            : 'neue oder geänderte Präsentationen'
          : rows.length === 1
            ? 'Präsentation'
            : 'Präsentationen',
        count: rows.length,
        path: rows.length === 1 ? `/${rows[0].id}` : undefined
      }
    ];
  },

  assistantContext(projectId, ctx) {
    const rows = ctx.db.all<{ data: string }>(
      'SELECT data FROM m_vspace_decks WHERE project_id = ? ORDER BY updated_at DESC LIMIT 5',
      projectId
    );
    if (!rows.length) return '';
    return (
      'V-SPACE-Präsentationen:\n' +
      rows
        .map((r) => {
          const d = JSON.parse(r.data) as DeckInput;
          return `- ${d.title} (${d.stations.length} Stationen: ${d.stations.map((s) => s.title).join(', ')})`;
        })
        .join('\n')
    );
  }
});

function renderDeck(ctx: ModuleContext, d: DeckRow) {
  const fw = framework(ctx);
  const html = renderHtml(fw.before, fw.after, toConfig(JSON.parse(d.data), d.id.slice(0, 6)));
  return raw(html, 'text/html; charset=utf-8', {
    'x-robots-tag': 'noindex, nofollow',
    'cache-control': 'no-store',
    // Das Framework lädt three.js und Schriften von CDNs; mehr ist nicht erlaubt.
    'content-security-policy':
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self'; connect-src 'self'; frame-ancestors 'self'"
  });
}

/** Prüft die ersten Bytes: passt der Inhalt zum angegebenen Bildtyp? */
export function looksLikeImage(mime: string, data: Buffer): boolean {
  if (mime === 'image/png') return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (mime === 'image/webp') return data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}

function asset(ctx: ModuleContext, d: DeckRow, rel: string | undefined) {
  if (!rel || rel.includes('..')) throw notFound();
  const fw = framework(ctx);
  const file = fw.files.get(rel);
  if (file && existsSync(file)) {
    return raw(readFileSync(file), contentType(rel), { 'cache-control': 'public, max-age=86400' });
  }
  const m = rel.match(/^img\/([a-zA-Z0-9._-]+)$/);
  if (m) {
    const img = ctx.db.get<ImageRow>('SELECT * FROM m_vspace_images WHERE deck_id = ? AND name = ?', d.id, m[1]);
    if (img) return raw(ctx.files.read(img.file_id), contentType(img.name), { 'cache-control': 'private, max-age=3600' });
  }
  throw notFound('Datei nicht gefunden.');
}
