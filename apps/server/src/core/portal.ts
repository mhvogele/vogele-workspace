/**
 * Kundenportal: Kundenkonten mit E-Mail und Passwort.
 *
 * Ein Kundenkonto (clients) bündelt die Kundenzugänge (guests) mehrerer Projekte. Rechte bleiben
 * am Zugang: Beim Öffnen eines Projekts entsteht eine normale Zugangs-Sitzung. Das Konto selbst
 * hat eine eigene Sitzung (Cookie `vw_client`), die nur die Übersicht und den Wechsel erlaubt.
 */
import type { FastifyReply } from 'fastify';
import { newId, type PortalClient, type Principal } from '@vw/sdk/shared';
import { all, get, run, type Db } from '../db';
import { guestUsable, type GuestRow } from './auth';
import { hashToken, newToken } from './security';

/** Name des Cookies für die Sitzung im Kundenportal. */
export const CLIENT_COOKIE = 'vw_client';
/** So lange bleibt eine Portal-Sitzung gültig. */
export const CLIENT_SESSION_DAYS = 30;
const SETUP_DAYS = 14;

/** Zeile der Tabelle `clients` (Kundenkonten im Portal). */
export interface ClientRow {
  id: string;
  email: string;
  name: string;
  password_hash: string | null;
  setup_token_hash: string | null;
  setup_expires_at: string | null;
  active: number;
  email_updates: number;
  created_at: string;
  created_by: string | null;
  last_login_at: string | null;
}

/** Kundenkonto in der Form für die Oberfläche (ohne Passwort-Hash und Token). */
export const publicClient = (c: ClientRow): PortalClient => ({ id: c.id, email: c.email, name: c.name, emailUpdates: !!c.email_updates });

/** Kundenkonten im Portal: anlegen, Einrichtungs-Links, Sitzungen, zugehörige Projektzugänge, letzte Besuche. */
export class Clients {
  constructor(
    private db: Db,
    private publicUrl: string
  ) {}

  byEmail(email: string) {
    return get<ClientRow>(this.db, 'SELECT * FROM clients WHERE email = ?', email.trim().toLowerCase());
  }
  byId(id: string) {
    return get<ClientRow>(this.db, 'SELECT * FROM clients WHERE id = ?', id);
  }

  /** Konto zur E-Mail holen oder anlegen */
  ensure(email: string, name: string, createdBy: string | null): ClientRow {
    const e = email.trim().toLowerCase();
    const found = this.byEmail(e);
    if (found) return found;
    const id = newId();
    run(
      this.db,
      'INSERT INTO clients (id, email, name, created_at, created_by) VALUES (?, ?, ?, ?, ?)',
      id,
      e,
      name.trim(),
      new Date().toISOString(),
      createdBy
    );
    return this.byId(id)!;
  }

  /**
   * Erzeugt einen Link zum Festlegen des Passworts. Einladungen gelten 14 Tage,
   * „Passwort vergessen“ nur kurz (`hours`), weil der Link im Postfach so gut wie ein Passwort ist.
   */
  issueSetupLink(clientId: string, opts: { hours?: number } = {}): { url: string; expiresAt: string } {
    const token = newToken();
    const expiresAt = new Date(Date.now() + (opts.hours ?? SETUP_DAYS * 24) * 36e5).toISOString();
    run(this.db, 'UPDATE clients SET setup_token_hash = ?, setup_expires_at = ? WHERE id = ?', hashToken(token), expiresAt, clientId);
    return { url: `${this.publicUrl}/kunde/einrichten/${token}`, expiresAt };
  }

  bySetupToken(token: string): ClientRow | null {
    const c = get<ClientRow>(this.db, 'SELECT * FROM clients WHERE setup_token_hash = ?', hashToken(String(token)));
    if (!c || !c.active || !c.setup_expires_at || new Date(c.setup_expires_at) < new Date()) return null;
    return c;
  }

  createSession(clientId: string, ip: string, ua: string): string {
    const token = newToken();
    const now = new Date();
    run(
      this.db,
      'INSERT INTO client_sessions (id, client_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
      hashToken(token),
      clientId,
      now.toISOString(),
      new Date(now.getTime() + CLIENT_SESSION_DAYS * 864e5).toISOString(),
      ip,
      ua.slice(0, 300)
    );
    return token;
  }
  destroySession(token: string) {
    run(this.db, 'DELETE FROM client_sessions WHERE id = ?', hashToken(token));
  }
  /** Beendet alle Portal-Sitzungen einer Person, auf Wunsch außer der aktuellen. */
  destroyAllFor(clientId: string, exceptToken?: string) {
    if (exceptToken) run(this.db, 'DELETE FROM client_sessions WHERE client_id = ? AND id <> ?', clientId, hashToken(exceptToken));
    else run(this.db, 'DELETE FROM client_sessions WHERE client_id = ?', clientId);
  }
  purgeExpired() {
    run(this.db, 'DELETE FROM client_sessions WHERE expires_at < ?', new Date().toISOString());
  }

  fromToken(token: string | undefined): ClientRow | null {
    if (!token) return null;
    const s = get<{ client_id: string; expires_at: string }>(
      this.db,
      'SELECT client_id, expires_at FROM client_sessions WHERE id = ?',
      hashToken(token)
    );
    if (!s || new Date(s.expires_at) < new Date()) return null;
    const c = this.byId(s.client_id);
    return c && c.active ? c : null;
  }

  /** Nutzbare Zugänge dieses Kontos (nicht widerrufen, nicht abgelaufen, Projekt nicht archiviert) */
  guests(clientId: string): (GuestRow & { slug: string; pname: string; pclient: string; color: string })[] {
    return all<GuestRow & { slug: string; pname: string; pclient: string; color: string; archived: number }>(
      this.db,
      `SELECT g.*, p.slug, p.name AS pname, p.client AS pclient, p.color, p.archived FROM guests g JOIN projects p ON p.id = g.project_id
       WHERE g.client_id = ? ORDER BY p.name`,
      clientId
    ).filter((g) => guestUsable(g) && !g.archived);
  }

  lastVisit(clientId: string, projectId: string): string | null {
    return (
      get<{ seen_at: string }>(this.db, 'SELECT seen_at FROM client_visits WHERE client_id = ? AND project_id = ?', clientId, projectId)
        ?.seen_at ?? null
    );
  }
  visit(clientId: string, projectId: string) {
    run(
      this.db,
      `INSERT INTO client_visits (client_id, project_id, seen_at) VALUES (?, ?, ?)
      ON CONFLICT(client_id, project_id) DO UPDATE SET seen_at = excluded.seen_at`,
      clientId,
      projectId,
      new Date().toISOString()
    );
  }

  /** Kundenkonten mit E-Mail-Benachrichtigung für ein Projekt (für „Neues im Portal“) */
  mailRecipients(projectId: string): { email: string; name: string; guest: GuestRow }[] {
    return all<GuestRow & { cemail: string; cname: string }>(
      this.db,
      `SELECT g.*, c.email AS cemail, c.name AS cname FROM guests g JOIN clients c ON c.id = g.client_id
       WHERE g.project_id = ? AND c.active = 1 AND c.email_updates = 1 AND c.password_hash IS NOT NULL`,
      projectId
    )
      .filter((g) => guestUsable(g))
      .map((g) => ({ email: g.cemail, name: g.cname, guest: g }));
  }
}

/** Ein Kundenzugang als handelnde Person (für Rechteprüfungen in Modulen). */
export function guestPrincipal(g: GuestRow): Principal {
  return {
    kind: 'guest',
    id: g.id,
    name: g.name || g.label,
    email: g.email,
    projectId: g.project_id,
    permissions: JSON.parse(g.permissions || '{}')
  };
}

/** Setzt das Portal-Cookie. */
export function setClientCookie(reply: FastifyReply, secure: boolean, token: string) {
  reply.setCookie(CLIENT_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: CLIENT_SESSION_DAYS * 86400 });
}
/** Löscht das Portal-Cookie. */
export function clearClientCookie(reply: FastifyReply, secure: boolean) {
  reply.clearCookie(CLIENT_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure });
}
