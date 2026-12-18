/**
 * Benachrichtigungen: Module melden „etwas ist passiert“ (z. B. Freigabe entschieden),
 * der Kern verteilt das an alle VOGELE-Personen mit Zugriff auf das Projekt.
 *
 * Jede Person stellt je Art selbst ein, ob sie es im Workspace (Glocke) und/oder per
 * E-Mail bekommt. Wer etwas selbst auslöst, bekommt dazu nichts. Gleiche Ereignisse
 * innerhalb einer Stunde (gleicher `groupKey`) werden zu einem Eintrag zusammengefasst.
 */
import { newId } from '@vw/sdk/shared';
import type { NotificationType, NotifyInput } from '@vw/sdk/server';
import { all, get, run, type Db } from '../db';
import type { Mailer } from './mail';
import type { GuestRow } from './auth';

/** Eine Benachrichtigungsart mit Modul und Schlüssel, für die Einstellungen. */
export interface NotificationTypeInfo extends NotificationType {
  /** Vollständiger Schlüssel, z. B. 'approvals.decided' */
  key: string;
  moduleId: string;
  moduleName: string;
}

/** Persönliche Einstellung je Benachrichtigungsart: in der Glocke, per E-Mail. */
export interface Pref {
  inApp: boolean;
  email: boolean;
}

const GROUP_MS = 60 * 60 * 1000;
const KEEP_DAYS = 90;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Verteilt Benachrichtigungen an Glocke und E-Mail, fasst Wiederholungen zusammen und räumt alte Einträge auf. */
export class Notifier {
  private types = new Map<string, NotificationTypeInfo>();
  private pending = new Set<Promise<void>>();

  /** Zuletzt an Kunden gemailte Gruppen (gegen Mehrfach-E-Mails innerhalb einer Stunde) */
  private clientSent = new Map<string, number>();

  constructor(
    private db: Db,
    private mailer: Mailer,
    private publicUrl: string,
    private log: (msg: string, extra?: object) => void,
    /** Kundenkonten mit E-Mail-Benachrichtigung, die dieses Modul im Projekt sehen dürfen */
    private clientRecipients: (projectId: string, moduleId: string) => { email: string; name: string; guest: GuestRow }[] = () => []
  ) {}

  register(moduleId: string, moduleName: string, list: NotificationType[] = []) {
    for (const t of list) {
      if (!/^[a-z][a-z0-9-]{1,40}$/.test(t.type)) throw new Error(`Ungültige Benachrichtigungsart „${t.type}“ in Modul ${moduleId}`);
      const key = `${moduleId}.${t.type}`;
      this.types.set(key, { ...t, key, moduleId, moduleName });
    }
  }

  allTypes(): NotificationTypeInfo[] {
    return [...this.types.values()];
  }

  prefs(userId: string): Map<string, Pref> {
    const stored = new Map(
      all<{ type: string; in_app: number; email: number }>(
        this.db,
        'SELECT type, in_app, email FROM notification_prefs WHERE user_id = ?',
        userId
      ).map((r) => [r.type, { inApp: !!r.in_app, email: !!r.email }])
    );
    const out = new Map<string, Pref>();
    for (const t of this.types.values()) out.set(t.key, stored.get(t.key) ?? { inApp: true, email: !!t.email });
    return out;
  }

  setPrefs(userId: string, list: { type: string; inApp: boolean; email: boolean }[]) {
    for (const p of list) {
      if (!this.types.has(p.type)) continue;
      run(
        this.db,
        `INSERT INTO notification_prefs (user_id, type, in_app, email) VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, type) DO UPDATE SET in_app = excluded.in_app, email = excluded.email`,
        userId,
        p.type,
        p.inApp ? 1 : 0,
        p.email ? 1 : 0
      );
    }
  }

  /** VOGELE-Personen mit Zugriff: Admins und Projektmitglieder (nur aktive Konten) */
  private recipients(projectId: string) {
    return all<{ id: string; email: string; name: string }>(
      this.db,
      `SELECT u.id, u.email, u.name FROM users u
      WHERE u.active = 1 AND (u.role = 'admin' OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = ? AND m.user_id = u.id))`,
      projectId
    );
  }

  send(moduleId: string, input: NotifyInput) {
    try {
      this.deliver(moduleId, input);
    } catch (e) {
      this.log('Benachrichtigung fehlgeschlagen', { moduleId, type: input.type, error: String(e) });
    }
  }

  private deliver(moduleId: string, input: NotifyInput) {
    const key = `${moduleId}.${input.type}`;
    if (!this.types.has(key)) throw new Error(`Unbekannte Benachrichtigungsart ${key}`);
    const project = get<{ slug: string; name: string; client: string }>(
      this.db,
      'SELECT slug, name, client FROM projects WHERE id = ?',
      input.projectId
    );
    if (!project) return;
    const link = `/p/${project.slug}/${moduleId}${input.path ?? ''}`;
    const title = input.title.slice(0, 300);
    const body = (input.body ?? '').slice(0, 2000);
    const now = new Date();
    const since = new Date(now.getTime() - GROUP_MS).toISOString();
    const actorId = input.actor?.kind === 'user' ? input.actor.id : null;

    // Einstellungen aller Empfänger zu diesem Ereignis in einer Abfrage (statt einer je Person)
    const typeInfo = this.types.get(key)!;
    const stored = new Map(
      all<{ user_id: string; in_app: number; email: number }>(
        this.db,
        'SELECT user_id, in_app, email FROM notification_prefs WHERE type = ?',
        key
      ).map((r) => [r.user_id, { inApp: !!r.in_app, email: !!r.email }])
    );
    for (const u of this.recipients(input.projectId)) {
      if (u.id === actorId) continue;
      const pref = stored.get(u.id) ?? { inApp: true, email: !!typeInfo.email };
      if (!pref.inApp && !pref.email) continue;
      const group = input.groupKey ? `${key}:${input.groupKey}` : '';
      const prev = group
        ? get<{ id: string }>(
            this.db,
            `SELECT id FROM notifications WHERE user_id = ? AND group_key = ? AND created_at >= ?
        AND (read_at IS NULL OR hidden = 1) ORDER BY created_at DESC LIMIT 1`,
            u.id,
            group,
            since
          )
        : undefined;
      if (prev) {
        run(
          this.db,
          'UPDATE notifications SET title = ?, body = ?, link = ?, count = count + 1, created_at = ? WHERE id = ?',
          title,
          body,
          link,
          now.toISOString(),
          prev.id
        );
        continue; // zusammengefasst: keine zweite E-Mail
      }
      run(
        this.db,
        `INSERT INTO notifications (id, user_id, project_id, type, title, body, link, group_key, hidden, created_at, read_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        newId(),
        u.id,
        input.projectId,
        key,
        title,
        body,
        link,
        group,
        pref.inApp ? 0 : 1,
        now.toISOString(),
        pref.inApp ? null : now.toISOString()
      );
      if (pref.email && this.mailer.isEnabled()) this.mail(u.email, project, title, body, link);
    }
    if (input.clients && this.mailer.isEnabled()) this.mailClients(moduleId, input, project, title, body);
  }

  private mailClients(moduleId: string, input: NotifyInput, project: { name: string; client: string }, title: string, body: string) {
    const now = Date.now();
    for (const [k, t] of this.clientSent) if (now - t > GROUP_MS) this.clientSent.delete(k);
    for (const r of this.clientRecipients(input.projectId, moduleId)) {
      if (input.actor?.kind === 'guest' && input.actor.id === r.guest.id) continue;
      const k = `${r.email}|${moduleId}.${input.type}|${input.groupKey ?? ''}`;
      if (input.groupKey && this.clientSent.has(k)) continue;
      this.clientSent.set(k, now);
      const url = `${this.publicUrl}/portal`;
      const text = `Guten Tag${r.name ? ' ' + r.name : ''},\n\nim Projekt „${project.name}“ gibt es Neues:\n\n${title}${body ? '\n' + body : ''}\n\nZum Kundenportal: ${url}\n\n--\nVOGELE · Diese E-Mails können Sie im Kundenportal abschalten.`;
      const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#010101;max-width:560px">
<p style="font-size:12px;color:#666;margin:0 0 12px">${esc(project.name)}</p>
<p style="font-size:17px;font-weight:bold;margin:0 0 10px">${esc(title)}</p>
${body ? `<p style="font-size:14px;line-height:1.5;margin:0 0 18px;white-space:pre-line">${esc(body)}</p>` : ''}
<p><a href="${esc(url)}" style="display:inline-block;background:#010101;color:#fff;text-decoration:none;padding:10px 18px;font-size:14px">Zum Kundenportal</a></p>
<p style="font-size:11px;color:#888;margin-top:28px">VOGELE · Diese E-Mails können Sie im Kundenportal abschalten.</p></div>`;
      const job = this.mailer
        .send({ to: r.email, subject: `[${project.name}] ${title}`, text, html })
        .catch((e) => this.log('E-Mail an Kunden konnte nicht gesendet werden', { error: String(e) }))
        .finally(() => this.pending.delete(job));
      this.pending.add(job);
    }
  }

  private mail(to: string, project: { name: string; client: string }, title: string, body: string, link: string) {
    const url = `${this.publicUrl}${link}`;
    const where = project.client ? `${project.client} · ${project.name}` : project.name;
    const text = `${title}\n\n${body ? body + '\n\n' : ''}Öffnen: ${url}\n\n--\nVOGELE Workspace · ${where}\nWas du per E-Mail bekommst, stellst du hier ein: ${this.publicUrl}/konto`;
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#010101;max-width:560px">
<p style="font-size:12px;color:#666;margin:0 0 12px">${esc(where)}</p>
<p style="font-size:17px;font-weight:bold;margin:0 0 10px">${esc(title)}</p>
${body ? `<p style="font-size:14px;line-height:1.5;margin:0 0 18px;white-space:pre-line">${esc(body)}</p>` : ''}
<p><a href="${esc(url)}" style="display:inline-block;background:#010101;color:#fff;text-decoration:none;padding:10px 18px;font-size:14px">Im Workspace öffnen</a></p>
<p style="font-size:11px;color:#888;margin-top:28px">VOGELE Workspace · <a href="${esc(this.publicUrl)}/konto" style="color:#888">E-Mail-Einstellungen ändern</a></p>
</div>`;
    const job = this.mailer
      .send({ to, subject: `[${project.name}] ${title}`, text, html })
      .catch((e) => this.log('E-Mail konnte nicht gesendet werden', { error: String(e) }))
      .finally(() => this.pending.delete(job));
    this.pending.add(job);
  }

  /** Für Tests und beim Herunterfahren: auf laufende E-Mails warten */
  async flush() {
    await Promise.all([...this.pending]);
  }

  list(userId: string, limit = 30) {
    const items = all<{
      id: string;
      project_id: string | null;
      project_name: string | null;
      type: string;
      title: string;
      body: string;
      link: string;
      count: number;
      created_at: string;
      read_at: string | null;
    }>(
      this.db,
      `SELECT n.*, p.name AS project_name FROM notifications n LEFT JOIN projects p ON p.id = n.project_id
       WHERE n.user_id = ? AND n.hidden = 0 ORDER BY n.created_at DESC LIMIT ?`,
      userId,
      limit
    );
    const unread = get<{ c: number }>(
      this.db,
      'SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND hidden = 0 AND read_at IS NULL',
      userId
    )!.c;
    return {
      unread,
      items: items.map((n) => ({
        id: n.id,
        projectId: n.project_id,
        projectName: n.project_name ?? '',
        type: n.type,
        title: n.title,
        body: n.body,
        link: n.link,
        count: n.count,
        createdAt: n.created_at,
        read: !!n.read_at
      }))
    };
  }

  markRead(userId: string, ids: string[] | 'all') {
    const now = new Date().toISOString();
    if (ids === 'all') run(this.db, 'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', now, userId);
    else
      for (const id of ids.slice(0, 200))
        run(this.db, 'UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL', now, id, userId);
  }

  purgeOld() {
    run(this.db, 'DELETE FROM notifications WHERE created_at < ?', new Date(Date.now() - KEEP_DAYS * 864e5).toISOString());
  }
}
