/**
 * Modul „Fragebögen“: VOGELE erstellt Fragebögen und teilt sie per Link.
 *
 *  - Bearbeiten nur VOGELE (manage). Kundenzugänge mit `comment` dürfen offene
 *    Fragebögen im Workspace beantworten, mit `view` nur sehen.
 *  - Öffentlicher Link /o/questionnaires/f/<token>: ohne Konto, optional mit Passwort
 *    und Ablaufdatum. Kein IP-Speicher, kein Tracking (Datensparsamkeit).
 *  - Antworten werden nach `retentionDays` automatisch gelöscht (tägliche Wartung).
 *  - Claude kann aus einem Briefing einen Entwurf mit Fragen erstellen.
 */
import { z } from 'zod';
import {
  type ModuleContext,
  assertFresh,
  badRequest,
  checkSecret,
  conflict,
  defineServerModule,
  forbidden,
  hashSecret,
  HttpError,
  nextStamp,
  notFound,
  raw,
  secureToken
} from '@vw/sdk/server';
import { newId, type Principal } from '@vw/sdk/shared';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanHtml, toHtml } from '@vw/sdk/html';
import { BUILTIN_TEMPLATES } from './templates';
import {
  answerText,
  formInput,
  type FormContent,
  isLayout,
  normalizeQuestions,
  QUESTION_TYPES,
  questionSchema,
  withDefaults,
  scaleRange,
  toCsv,
  validateAnswers,
  type Question
} from './schema';

interface FormRow {
  id: string;
  project_id: string;
  title: string;
  intro: string;
  thanks: string;
  questions: string;
  consent_text: string;
  ask_name: number;
  retention_days: number;
  status: 'draft' | 'open' | 'closed';
  token: string | null;
  password_hash: string | null;
  expires_at: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  updated_by_name: string | null;
}
interface ResponseRow {
  id: string;
  form_id: string;
  project_id: string;
  answers: string;
  respondent: string;
  via: string;
  consent_at: string | null;
  created_at: string;
}

/** Fragen eines Fragebogens, ältere Fassungen um neue Felder ergänzt */
const qsOf = (f: Pick<FormRow, 'questions'>): Question[] => normalizeQuestions(JSON.parse(f.questions));
const who = (p: Principal) => p.name || p.email;
const isStaff = (p: Principal) => p.kind === 'user';

export default defineServerModule({
  id: 'questionnaires',
  name: 'Fragebögen',
  version: '1.0.0',
  description: 'Fragebögen erstellen, per Link teilen und Antworten auswerten.',
  icon: 'form',
  guestLevels: ['view', 'comment'],
  notifications: [
    { type: 'answered', label: 'Neue Antwort auf einen Fragebogen', email: true },
    { type: 'opened', label: 'Fragebogen für Kunden geöffnet' }
  ],
  migrations: [
    {
      id: '001-start',
      sql: `CREATE TABLE m_questionnaires_forms (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, intro TEXT NOT NULL, thanks TEXT NOT NULL,
      questions TEXT NOT NULL, consent_text TEXT NOT NULL, ask_name INTEGER NOT NULL DEFAULT 1, retention_days INTEGER NOT NULL DEFAULT 365,
      status TEXT NOT NULL DEFAULT 'draft', token TEXT UNIQUE, password_hash TEXT, expires_at TEXT,
      created_by_name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX m_questionnaires_forms_project ON m_questionnaires_forms(project_id, updated_at);
    CREATE TABLE m_questionnaires_responses (
      id TEXT PRIMARY KEY, form_id TEXT NOT NULL REFERENCES m_questionnaires_forms(id) ON DELETE CASCADE, project_id TEXT NOT NULL,
      answers TEXT NOT NULL, respondent TEXT NOT NULL, via TEXT NOT NULL, consent_at TEXT, created_at TEXT NOT NULL);
    CREATE INDEX m_questionnaires_responses_form ON m_questionnaires_responses(form_id, created_at)`
    },
    {
      id: '002-updated-by',
      sql: `ALTER TABLE m_questionnaires_forms ADD COLUMN updated_by_name TEXT`
    },
    {
      id: '003-templates',
      sql: `CREATE TABLE m_questionnaires_templates (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, content TEXT NOT NULL,
      created_by_name TEXT NOT NULL, created_at TEXT NOT NULL)`
    }
  ],

  routes(r, ctx) {
    const store = makeStore(ctx);
    const count = (formId: string) =>
      ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM m_questionnaires_responses WHERE form_id = ?', formId)!.n;
    const link = (f: FormRow) => (f.token ? `${ctx.publicUrl}/o/questionnaires/f/${f.token}` : null);
    const toForm = (f: FormRow, p: Principal) => ({
      id: f.id,
      title: f.title,
      intro: toHtml(f.intro),
      thanks: f.thanks,
      questions: qsOf(f),
      consentText: f.consent_text,
      askName: !!f.ask_name,
      retentionDays: f.retention_days,
      status: f.status,
      createdByName: f.created_by_name,
      createdAt: f.created_at,
      updatedAt: f.updated_at,
      ...(isStaff(p) ? { link: link(f), hasPassword: !!f.password_hash, expiresAt: f.expires_at, responses: count(f.id) } : {})
    });
    const load = (projectId: string, id: string, p: Principal) => {
      const f = ctx.db.get<FormRow>('SELECT * FROM m_questionnaires_forms WHERE id = ? AND project_id = ?', id, projectId);
      // Kunden sehen nur offene Fragebögen
      if (!f || (!isStaff(p) && f.status !== 'open')) throw notFound('Fragebogen nicht gefunden.');
      return f;
    };

    r.get('/types', { level: 'view' }, () => QUESTION_TYPES);

    /** Vorlagen: mitgelieferte und eigene (für alle Projekte des Workspace) */
    r.get('/templates', { level: 'manage' }, () => [
      ...BUILTIN_TEMPLATES,
      ...ctx.db
        .all<{ id: string; title: string; description: string; content: string }>(
          'SELECT id, title, description, content FROM m_questionnaires_templates ORDER BY title'
        )
        .map((t) => {
          const c = JSON.parse(t.content) as FormContent;
          return {
            id: t.id,
            title: t.title,
            description: t.description,
            builtin: false,
            content: { ...c, questions: normalizeQuestions(c.questions) }
          };
        })
    ]);
    r.post(
      '/forms/:id/as-template',
      {
        level: 'manage',
        body: z.object({ title: z.string().trim().min(1).max(200), description: z.string().trim().max(500).default('') })
      },
      (req) => {
        const f = load(req.projectId, req.params.id, req.principal);
        const id = newId();
        ctx.db.run(
          'INSERT INTO m_questionnaires_templates (id, title, description, content, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          id,
          req.body.title,
          req.body.description,
          JSON.stringify(snapshot(f)),
          who(req.principal),
          new Date().toISOString()
        );
        ctx.audit.log(req, 'questionnaire.template_saved', { id, form: f.id });
        return { id };
      }
    );
    r.delete('/templates/:tid', { level: 'manage' }, (req) => {
      const { changes } = ctx.db.run('DELETE FROM m_questionnaires_templates WHERE id = ?', req.params.tid);
      if (!changes) throw notFound('Vorlage nicht gefunden (mitgelieferte Vorlagen lassen sich nicht löschen).');
      ctx.audit.log(req, 'questionnaire.template_deleted', { id: req.params.tid });
      return { ok: true };
    });

    r.get('/forms', { level: 'view' }, (req) => {
      const rows = ctx.db.all<FormRow>(
        `SELECT * FROM m_questionnaires_forms WHERE project_id = ? ${isStaff(req.principal) ? '' : "AND status = 'open'"} ORDER BY updated_at DESC`,
        req.projectId
      );
      return rows.map((f) => toForm(f, req.principal));
    });

    r.get('/forms/:id', { level: 'view' }, (req) => toForm(load(req.projectId, req.params.id, req.principal), req.principal));

    r.post('/forms', { level: 'manage', body: formInput }, (req) => {
      const id = newId();
      const now = new Date().toISOString();
      const b = req.body;
      ctx.db.run(
        `INSERT INTO m_questionnaires_forms (id, project_id, title, intro, thanks, questions, consent_text, ask_name, retention_days, status, created_by_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
        id,
        req.projectId,
        b.title,
        cleanHtml(b.intro),
        b.thanks,
        JSON.stringify(uniqueIds(b.questions)),
        b.consentText,
        +b.askName,
        b.retentionDays,
        who(req.principal),
        now,
        now
      );
      ctx.audit.log(req, 'questionnaire.created', { id, title: b.title });
      const created = load(req.projectId, id, req.principal);
      ctx.history.record({
        projectId: req.projectId,
        kind: 'form',
        entityId: id,
        data: snapshot(created),
        byName: who(req.principal),
        note: 'Angelegt'
      });
      return toForm(created, req.principal);
    });

    /** Inhalt eines Fragebogens, wie er im Verlauf landet */
    const snapshot = (f: FormRow): FormContent => ({
      title: f.title,
      intro: toHtml(f.intro),
      thanks: f.thanks,
      questions: qsOf(f),
      consentText: f.consent_text,
      askName: !!f.ask_name,
      retentionDays: f.retention_days
    });
    /** Speichert neuen Inhalt; prüft vorher, dass beantwortete Fragen erhalten bleiben. */
    const write = (f: FormRow, b: FormContent, p: Principal, note?: string) => {
      // Nach den ersten Antworten dürfen Fragen nicht mehr entfernt oder umgetypt werden, sonst passen alte Antworten nicht mehr.
      if (count(f.id) > 0) {
        const before = qsOf(f);
        for (const q of before) {
          const now = b.questions.find((x) => x.id === q.id);
          if (!now || now.type !== q.type)
            throw conflict(`Es gibt schon Antworten. Die Frage „${q.label}“ kann nicht mehr entfernt oder in der Art geändert werden.`);
        }
      }
      ctx.db.run(
        `UPDATE m_questionnaires_forms SET title = ?, intro = ?, thanks = ?, questions = ?, consent_text = ?, ask_name = ?, retention_days = ?, updated_at = ?, updated_by_name = ? WHERE id = ?`,
        b.title,
        cleanHtml(b.intro),
        b.thanks,
        JSON.stringify(uniqueIds(b.questions)),
        b.consentText,
        +b.askName,
        b.retentionDays,
        nextStamp(f.updated_at),
        who(p),
        f.id
      );
      const after = ctx.db.get<FormRow>('SELECT * FROM m_questionnaires_forms WHERE id = ?', f.id)!;
      ctx.history.record({ projectId: f.project_id, kind: 'form', entityId: f.id, data: snapshot(after), byName: who(p), note });
      return after;
    };

    r.put('/forms/:id', { level: 'manage', body: formInput.extend({ baseUpdatedAt: z.string().optional() }) }, (req) => {
      const f = load(req.projectId, req.params.id, req.principal);
      const { baseUpdatedAt, ...b } = req.body;
      assertFresh(baseUpdatedAt, { updatedAt: f.updated_at, updatedByName: f.updated_by_name });
      write(f, b, req.principal);
      ctx.audit.log(req, 'questionnaire.updated', { id: f.id });
      return toForm(load(req.projectId, f.id, req.principal), req.principal);
    });

    r.get('/forms/:id/history', { level: 'manage' }, (req) =>
      ctx.history.list(req.projectId, 'form', load(req.projectId, req.params.id, req.principal).id)
    );
    r.get('/forms/:id/history/:rid', { level: 'manage' }, (req) => {
      const rev = ctx.history.get<FormContent>(req.projectId, 'form', load(req.projectId, req.params.id, req.principal).id, req.params.rid);
      if (!rev) throw notFound('Fassung nicht gefunden.');
      return rev;
    });
    r.post('/forms/:id/restore/:rid', { level: 'manage', body: z.object({ baseUpdatedAt: z.string().optional() }) }, (req) => {
      const f = load(req.projectId, req.params.id, req.principal);
      assertFresh(req.body.baseUpdatedAt, { updatedAt: f.updated_at, updatedByName: f.updated_by_name });
      const rev = ctx.history.get<FormContent>(req.projectId, 'form', f.id, req.params.rid);
      if (!rev) throw notFound('Fassung nicht gefunden.');
      write(f, rev.data, req.principal, 'Wiederhergestellt');
      ctx.audit.log(req, 'questionnaire.restored', { id: f.id, revision: rev.id });
      return toForm(load(req.projectId, f.id, req.principal), req.principal);
    });

    r.delete('/forms/:id', { level: 'manage' }, (req) => {
      const f = load(req.projectId, req.params.id, req.principal);
      ctx.db.run('DELETE FROM m_questionnaires_forms WHERE id = ?', f.id);
      ctx.history.drop(req.projectId, 'form', f.id);
      ctx.audit.log(req, 'questionnaire.deleted', { id: f.id, title: f.title });
      return { ok: true };
    });

    /** Veröffentlichen bzw. Link-Einstellungen ändern */
    r.post(
      '/forms/:id/share',
      {
        level: 'manage',
        body: z.object({
          status: z.enum(['draft', 'open', 'closed']),
          password: z.string().max(200).optional(),
          removePassword: z.boolean().optional(),
          expiresAt: z.string().datetime().nullable().optional(),
          renewLink: z.boolean().optional()
        })
      },
      (req) => {
        const f = load(req.projectId, req.params.id, req.principal);
        const b = req.body;
        if (b.status === 'open' && !qsOf(f).some((q) => !isLayout(q.type))) throw badRequest('Der Fragebogen hat noch keine Fragen.');
        let token = f.token;
        if (b.status === 'open' && (!token || b.renewLink)) token = secureToken();
        let hash = f.password_hash;
        if (b.removePassword) hash = null;
        if (b.password) {
          if (b.password.length < 6) throw badRequest('Das Passwort braucht mindestens 6 Zeichen.');
          hash = hashSecret(b.password);
        }
        const expires = b.expiresAt === undefined ? f.expires_at : b.expiresAt;
        ctx.db.run(
          'UPDATE m_questionnaires_forms SET status = ?, token = ?, password_hash = ?, expires_at = ?, updated_at = ?, updated_by_name = ? WHERE id = ?',
          b.status,
          token,
          hash,
          expires,
          nextStamp(f.updated_at),
          who(req.principal),
          f.id
        );
        ctx.audit.log(req, 'questionnaire.shared', {
          id: f.id,
          status: b.status,
          password: !!hash,
          expiresAt: expires,
          renewed: !!b.renewLink
        });
        if (b.status === 'open' && f.status !== 'open') {
          ctx.notify.send({
            projectId: req.projectId,
            type: 'opened',
            actor: req.principal,
            path: `/${f.id}`,
            groupKey: f.id,
            clients: true,
            title: `Fragebogen zum Ausfüllen: ${f.title}`,
            body: `geöffnet von ${who(req.principal)}`
          });
        }
        return toForm(load(req.projectId, f.id, req.principal), req.principal);
      }
    );

    /** Im Workspace beantworten (Kundenzugang mit „comment“ oder VOGELE zum Testen) */
    r.post(
      '/forms/:id/answer',
      { level: 'comment', body: z.object({ answers: z.record(z.string(), z.unknown()), consent: z.boolean().default(false) }) },
      (req) => {
        const f = load(req.projectId, req.params.id, req.principal);
        if (f.status !== 'open') throw conflict('Dieser Fragebogen ist nicht geöffnet.');
        const id = store(
          f,
          req.body.answers,
          req.body.consent,
          who(req.principal),
          isStaff(req.principal) ? 'workspace (VOGELE)' : 'workspace',
          req.principal
        );
        ctx.audit.log(req, 'questionnaire.answered', { id: f.id });
        return { ok: true, id, thanks: f.thanks };
      }
    );

    r.get('/forms/:id/responses', { level: 'manage' }, (req) => {
      const f = load(req.projectId, req.params.id, req.principal);
      return ctx.db
        .all<ResponseRow>('SELECT * FROM m_questionnaires_responses WHERE form_id = ? ORDER BY created_at DESC', f.id)
        .map((x) => ({
          id: x.id,
          answers: JSON.parse(x.answers),
          respondent: x.respondent,
          via: x.via,
          consentAt: x.consent_at,
          createdAt: x.created_at
        }));
    });

    r.get('/forms/:id/summary', { level: 'manage' }, (req) => {
      const f = load(req.projectId, req.params.id, req.principal);
      const qs = qsOf(f);
      const rows = ctx.db
        .all<ResponseRow>('SELECT answers FROM m_questionnaires_responses WHERE form_id = ?', f.id)
        .map((x) => JSON.parse(x.answers));
      return {
        total: rows.length,
        questions: qs
          .filter((q) => !isLayout(q.type))
          .map((q) =>
            summarize(
              q,
              rows.map((a) => a[q.id])
            )
          )
      };
    });

    r.get('/forms/:id/export.csv', { level: 'manage' }, (req) => {
      const f = load(req.projectId, req.params.id, req.principal);
      const qs = qsOf(f).filter((q) => !isLayout(q.type));
      const rows = ctx.db.all<ResponseRow>('SELECT * FROM m_questionnaires_responses WHERE form_id = ? ORDER BY created_at', f.id);
      const csv = toCsv([
        ['Eingang', 'Name', 'Über', ...qs.map((q) => q.label)],
        ...rows.map((x) => {
          const a = JSON.parse(x.answers);
          return [x.created_at, x.respondent, x.via, ...qs.map((q) => answerText(a[q.id]))];
        })
      ]);
      ctx.audit.log(req, 'questionnaire.exported', { id: f.id, rows: rows.length });
      return raw(csv, 'text/csv; charset=utf-8', { 'content-disposition': `attachment; filename="${fileSafe(f.title)}.csv"` });
    });

    r.delete('/responses/:rid', { level: 'manage' }, (req) => {
      const x = ctx.db.get<ResponseRow>(
        'SELECT * FROM m_questionnaires_responses WHERE id = ? AND project_id = ?',
        req.params.rid,
        req.projectId
      );
      if (!x) throw notFound('Antwort nicht gefunden.');
      ctx.db.run('DELETE FROM m_questionnaires_responses WHERE id = ?', x.id);
      ctx.audit.log(req, 'questionnaire.response_deleted', { form: x.form_id });
      return { ok: true };
    });

    /** Claude: Entwurf aus Briefing (wird nicht gespeichert, die Oberfläche übernimmt ihn) */
    r.post('/draft', { level: 'manage', body: z.object({ briefing: z.string().trim().min(10).max(8000) }) }, async (req) => {
      const draft = await ctx.ai.json({
        projectId: req.projectId,
        system:
          'Du entwirfst Fragebögen für die Designagentur VOGELE (z. B. Briefings, Website-Anforderungen, Feedback). Deutsch, Sie-Form, klar und kurz. Nutze passende Fragetypen.',
        prompt: `Erstelle einen Fragebogen zu diesem Briefing:\n\n${req.body.briefing}\n\nFragetypen: ${Object.entries(QUESTION_TYPES)
          .map(([k, v]) => `${k} (${v})`)
          .join(
            ', '
          )}. Für single, dropdown, multi und ranking mindestens zwei Optionen (options). Matrix: Zeilen in rows, Spalten in options. Für scale/nps Beschriftung der Enden in minLabel/maxLabel. Mit „page“ (ohne Text) teilen Sie lange Fragebögen in Seiten. Nicht benötigte Felder leer lassen.`,
        schema: z.object({
          title: z.string(),
          intro: z.string(),
          questions: z.array(
            z.object({
              type: z.enum(Object.keys(QUESTION_TYPES) as [keyof typeof QUESTION_TYPES]),
              label: z.string(),
              help: z.string(),
              required: z.boolean(),
              options: z.array(z.string()),
              rows: z.array(z.string()),
              minLabel: z.string(),
              maxLabel: z.string()
            })
          )
        })
      });
      ctx.audit.log(req, 'questionnaire.draft');
      return {
        ...draft,
        intro: plainOrHtml(draft.intro),
        questions: draft.questions
          .map((q) => withDefaults({ ...q, id: newId().slice(0, 12), ...(q.type === 'scale' ? { min: 1, max: 5 } : {}) }))
          // Unvollständige Vorschläge (z. B. Auswahl ohne Optionen) weglassen statt den ganzen Entwurf abzulehnen
          .filter((q) => questionSchema.safeParse(q).success)
      };
    });
  },

  publicRoutes(r, ctx) {
    const store = makeStore(ctx);
    /** Briefbogen-Grafiken (Kopf und Fuß) für Formular und Druck */
    const brand: Record<string, Buffer> = {};
    r.get('/brand/:file', (req) => {
      const file = req.params.file;
      if (file !== 'kopf.png' && file !== 'fuss.png') throw notFound('Datei nicht gefunden.');
      brand[file] ??= readFileSync(path.join(ctx.assetsDir, 'brand', file));
      return raw(brand[file], 'image/png', { 'cache-control': 'public, max-age=86400' });
    });
    const byToken = (token: string) => {
      const f = ctx.db.get<FormRow>('SELECT * FROM m_questionnaires_forms WHERE token = ?', token);
      if (!f || f.status === 'draft') throw notFound('Dieser Fragebogen ist nicht (mehr) verfügbar.');
      if (f.status === 'closed') throw new HttpError(410, 'Dieser Fragebogen ist geschlossen.');
      if (f.expires_at && f.expires_at < new Date().toISOString()) throw new HttpError(410, 'Dieser Fragebogen ist abgelaufen.');
      return f;
    };
    const publicForm = (f: FormRow) => ({
      title: f.title,
      intro: toHtml(f.intro),
      thanks: f.thanks,
      questions: qsOf(f),
      consentText: f.consent_text,
      askName: !!f.ask_name
    });

    r.get('/f/:token', (req) => {
      const f = byToken(req.params.token);
      if (f.password_hash) return { needsPassword: true, title: f.title };
      return publicForm(f);
    });

    /** Passwortgeschützte Fragebögen: Passwort prüfen und Fragen liefern */
    r.post('/f/:token/open', { body: z.object({ password: z.string().max(200) }) }, (req) => {
      const f = byToken(req.params.token);
      if (f.password_hash && !checkSecret(req.body.password, f.password_hash)) throw forbidden('Das Passwort stimmt nicht.');
      return publicForm(f);
    });

    r.post(
      '/f/:token',
      {
        body: z.object({
          password: z.string().max(200).optional(),
          name: z.string().trim().max(200).default(''),
          answers: z.record(z.string(), z.unknown()),
          consent: z.boolean().default(false),
          /** Honigtopf gegen Bots: muss leer bleiben */
          website: z.string().max(500).optional()
        })
      },
      (req) => {
        const f = byToken(req.params.token);
        // Bot erkannt: freundlich antworten, aber nichts speichern (sonst lernt der Bot dazu)
        if (req.body.website) return { ok: true, thanks: f.thanks };
        if (f.password_hash && !checkSecret(req.body.password ?? '', f.password_hash)) throw forbidden('Das Passwort stimmt nicht.');
        const id = store(f, req.body.answers, req.body.consent, f.ask_name ? req.body.name || 'ohne Namen' : 'anonym', 'Link');
        ctx.audit.log({ projectId: f.project_id, principal: null }, 'questionnaire.answered', { id: f.id, via: 'Link' });
        return { ok: true, id, thanks: f.thanks };
      }
    );
  },

  onProjectDelete(projectId, ctx) {
    ctx.db.run('DELETE FROM m_questionnaires_responses WHERE project_id = ?', projectId);
    ctx.db.run('DELETE FROM m_questionnaires_forms WHERE project_id = ?', projectId);
  },

  /** Löschfristen: Antworten nach retention_days Tagen entfernen */
  maintenance(ctx) {
    const forms = ctx.db.all<{ id: string; project_id: string; retention_days: number }>(
      'SELECT id, project_id, retention_days FROM m_questionnaires_forms WHERE retention_days > 0'
    );
    for (const f of forms) {
      const before = new Date(Date.now() - f.retention_days * 86_400_000).toISOString();
      const { changes } = ctx.db.run('DELETE FROM m_questionnaires_responses WHERE form_id = ? AND created_at < ?', f.id, before);
      if (changes) ctx.audit.log({ projectId: f.project_id, principal: null }, 'questionnaire.retention', { id: f.id, deleted: changes });
    }
  },

  portalSummary({ projectId, since }, ctx) {
    const rows = ctx.db.all<{ id: string }>(
      "SELECT id FROM m_questionnaires_forms WHERE project_id = ? AND status = 'open' AND updated_at > ?",
      projectId,
      since ?? '1970-01-01'
    );
    return [
      {
        label: rows.length === 1 ? 'Fragebogen zum Ausfüllen' : 'Fragebögen zum Ausfüllen',
        count: rows.length,
        path: rows.length === 1 ? `/${rows[0].id}` : undefined
      }
    ];
  },

  assistantContext(projectId, ctx) {
    const rows = ctx.db.all<{ title: string; status: string }>(
      'SELECT title, status FROM m_questionnaires_forms WHERE project_id = ? ORDER BY updated_at DESC LIMIT 10',
      projectId
    );
    return rows.length ? 'Fragebögen:\n' + rows.map((r) => `- ${r.title} (${r.status})`).join('\n') : '';
  }
});

/** Antwort prüfen und speichern (für Workspace und öffentlichen Link) */
function makeStore(ctx: ModuleContext) {
  return function store(
    f: FormRow,
    answers: Record<string, unknown>,
    consent: boolean,
    respondent: string,
    via: string,
    actor: Principal | null = null
  ) {
    if (f.consent_text && !consent) throw badRequest('Bitte stimmen Sie dem Datenschutzhinweis zu.');
    const v = validateAnswers(qsOf(f), answers);
    if (!v.ok) throw badRequest(v.error);
    const id = newId();
    const now = new Date().toISOString();
    ctx.db.run(
      'INSERT INTO m_questionnaires_responses (id, form_id, project_id, answers, respondent, via, consent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      f.id,
      f.project_id,
      JSON.stringify(v.answers),
      respondent.slice(0, 200),
      via,
      f.consent_text ? now : null,
      now
    );
    ctx.events.emit('questionnaires.answered', { projectId: f.project_id, formId: f.id, responseId: id });
    ctx.notify.send({
      projectId: f.project_id,
      type: 'answered',
      actor,
      path: `/${f.id}`,
      title: `Neue Antwort: ${f.title}`,
      body: `${['anonym', 'ohne Namen'].includes(respondent) ? 'Ohne Namen' : `von ${respondent.slice(0, 200)}`} (über ${via})`
    });
    return id;
  };
}

function uniqueIds(qs: Question[]) {
  const seen = new Set<string>();
  for (const q of qs) {
    if (seen.has(q.id)) throw badRequest('Zwei Fragen haben dieselbe Kennung.');
    seen.add(q.id);
  }
  return qs;
}

function summarize(q: Question, values: unknown[]) {
  const given = values.filter((v) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length));
  const base = { id: q.id, label: q.label, type: q.type, answered: given.length };
  const avg = (nums: number[]) => (nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null);
  if (q.type === 'single' || q.type === 'dropdown' || q.type === 'multi') {
    const counts: Record<string, number> = Object.fromEntries(q.options.map((o) => [o, 0]));
    const other: string[] = [];
    for (const v of given)
      for (const o of Array.isArray(v) ? v : [v]) {
        if (typeof o !== 'string') continue;
        if (o in counts) counts[o]++;
        else other.push(o);
      }
    if (q.allowOther) counts['Sonstiges'] = other.length;
    return { ...base, counts, ...(other.length ? { samples: other.slice(-20) } : {}) };
  }
  if (q.type === 'yesno')
    return { ...base, counts: { Ja: given.filter((v) => v === true).length, Nein: given.filter((v) => v === false).length } };
  if (q.type === 'scale' || q.type === 'nps') {
    const [lo, hi] = scaleRange(q);
    const nums = given.map(Number).filter(Number.isFinite);
    const counts: Record<string, number> = {};
    for (let n = lo; n <= hi; n++) counts[n] = 0;
    for (const n of nums) if (n in counts) counts[n]++;
    const extra =
      q.type === 'nps' && nums.length
        ? { nps: Math.round(((nums.filter((n) => n >= 9).length - nums.filter((n) => n <= 6).length) / nums.length) * 100) }
        : {};
    return { ...base, counts, average: avg(nums), ...extra };
  }
  if (q.type === 'number')
    return { ...base, average: avg(given.map(Number).filter(Number.isFinite)), samples: given.slice(-20).map((v) => answerText(v as any)) };
  if (q.type === 'matrix') {
    const matrix: Record<string, Record<string, number>> = Object.fromEntries(
      q.rows.map((r) => [r, Object.fromEntries(q.options.map((o) => [o, 0]))])
    );
    for (const v of given)
      if (v && typeof v === 'object')
        for (const [r, c] of Object.entries(v as Record<string, string>)) if (matrix[r] && c in matrix[r]) matrix[r][c]++;
    return { ...base, matrix };
  }
  if (q.type === 'ranking') {
    // Durchschnittlicher Platz je Punkt (1 = vorne), sortiert
    const pos: Record<string, number[]> = Object.fromEntries(q.options.map((o) => [o, []]));
    for (const v of given) if (Array.isArray(v)) v.forEach((o, i) => pos[o]?.push(i + 1));
    const ranking = q.options.map((o) => ({ option: o, average: avg(pos[o]) })).sort((a, b) => (a.average ?? 99) - (b.average ?? 99));
    return { ...base, ranking };
  }
  return { ...base, samples: given.slice(-20).map((v) => answerText(v as any)) };
}

const plainOrHtml = (s: string) => toHtml(s);
const fileSafe = (s: string) =>
  s
    .replace(/[^\p{L}\p{N} _-]+/gu, '')
    .trim()
    .slice(0, 80) || 'fragebogen';
