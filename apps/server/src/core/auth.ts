/**
 * Anmeldung und Rechte.
 *
 * - VOGELE-Konten (users): Admin sieht alles, Mitglied sieht Projekte, in denen es eingetragen ist.
 * - Kundenzugänge (guests): Link mit geheimem Token, optional Passwort und Ablaufdatum.
 *   Ein Zugang gilt für genau ein Projekt und hat je Modul eine Stufe (view/comment/edit).
 * - Sitzungen: Cookie `vw_session` (httpOnly, SameSite=Lax), in der DB nur als Hash.
 */
import type { Level, Principal } from '@vw/sdk/shared';
import { allows, LEVELS } from '@vw/sdk/shared';
import { get, run, type Db } from '../db';
import { hashToken, newToken } from './security';

/** Name des Sitzungs-Cookies für VOGELE-Konten und Kundenzugänge. */
export const SESSION_COOKIE = 'vw_session';
/** So lange bleibt eine Sitzung ohne neue Anmeldung gültig. */
export const SESSION_DAYS = 30;

/** Zeile der Tabelle `users` (VOGELE-Konten). */
export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  password_hash: string | null;
  active: number;
  setup_token_hash: string | null;
  setup_expires_at: string | null;
  created_at: string;
  last_login_at: string | null;
}
/** Zeile der Tabelle `guests` (Kundenzugänge je Projekt). */
export interface GuestRow {
  id: string;
  project_id: string;
  label: string;
  name: string;
  email: string;
  token_hash: string;
  password_hash: string | null;
  permissions: string;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  created_by: string | null;
  last_used_at: string | null;
  client_id?: string | null;
}

/** Ob ein Kundenzugang gerade benutzt werden darf (aktiv und nicht abgelaufen). */
export const guestUsable = (g: GuestRow, now = new Date()) => !g.revoked_at && (!g.expires_at || new Date(g.expires_at) > now);

/** Sitzungen, Anmeldung und Rechte: wer darf in welchem Projekt und Modul was. */
export class Auth {
  constructor(private db: Db) {}

  createSession(kind: 'user' | 'guest', subjectId: string, ip: string, ua: string): string {
    const token = newToken();
    const now = new Date();
    const expires = new Date(now.getTime() + SESSION_DAYS * 864e5);
    run(
      this.db,
      'INSERT INTO sessions (id, kind, subject_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
      hashToken(token),
      kind,
      subjectId,
      now.toISOString(),
      expires.toISOString(),
      ip,
      ua.slice(0, 300)
    );
    return token;
  }

  destroySession(token: string) {
    run(this.db, 'DELETE FROM sessions WHERE id = ?', hashToken(token));
  }

  destroyAllFor(kind: 'user' | 'guest', subjectId: string, exceptToken?: string) {
    if (exceptToken)
      run(this.db, 'DELETE FROM sessions WHERE kind = ? AND subject_id = ? AND id <> ?', kind, subjectId, hashToken(exceptToken));
    else run(this.db, 'DELETE FROM sessions WHERE kind = ? AND subject_id = ?', kind, subjectId);
  }

  purgeExpired() {
    run(this.db, 'DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
  }

  principal(token: string | undefined): Principal | null {
    if (!token) return null;
    const s = get<{ kind: 'user' | 'guest'; subject_id: string; expires_at: string }>(
      this.db,
      'SELECT kind, subject_id, expires_at FROM sessions WHERE id = ?',
      hashToken(token)
    );
    if (!s || new Date(s.expires_at) < new Date()) return null;
    if (s.kind === 'user') {
      const u = get<UserRow>(this.db, 'SELECT * FROM users WHERE id = ?', s.subject_id);
      if (!u || !u.active) return null;
      return { kind: 'user', id: u.id, name: u.name, email: u.email, role: u.role };
    }
    const g = get<GuestRow>(this.db, 'SELECT * FROM guests WHERE id = ?', s.subject_id);
    if (!g || !guestUsable(g)) return null;
    return {
      kind: 'guest',
      id: g.id,
      name: g.name || g.label,
      email: g.email,
      projectId: g.project_id,
      permissions: JSON.parse(g.permissions || '{}')
    };
  }

  isMember(userId: string, projectId: string): boolean {
    return !!get(this.db, 'SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?', projectId, userId);
  }

  /**
   * Stufe eines Nutzers in einem Projekt (ohne moduleId) oder einem Modul des Projekts.
   * `guestCap` begrenzt, was ein Kunde in diesem Modul höchstens haben kann.
   */
  level(p: Principal | null, projectId: string, moduleId?: string, guestCap?: Level[]): Level {
    if (!p) return 'none';
    if (p.kind === 'user') {
      if (p.role === 'admin' || this.isMember(p.id, projectId)) return 'manage';
      return 'none';
    }
    if (p.projectId !== projectId) return 'none';
    if (!moduleId) return 'view';
    const want = p.permissions[moduleId] ?? 'none';
    if (!guestCap?.length) return 'none';
    const max = guestCap.reduce<Level>((a, b) => (allows(b, a) ? b : a), 'none');
    return allows(max, want) ? want : max;
  }
}

/** Prüft eine Rechte-Map für Kundenzugänge: nur bekannte Stufen, nie `manage`. */
export function sanitizePermissions(input: Record<string, unknown>, allowed: Map<string, Level[]>): Record<string, Level> {
  const out: Record<string, Level> = {};
  for (const [mod, lvl] of Object.entries(input ?? {})) {
    const caps = allowed.get(mod);
    if (!caps || !caps.length) continue;
    if (typeof lvl !== 'string' || !LEVELS.includes(lvl as Level) || lvl === 'manage' || lvl === 'none') continue;
    if (caps.includes(lvl as Level)) out[mod] = lvl as Level;
  }
  return out;
}
