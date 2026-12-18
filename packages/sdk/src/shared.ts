/**
 * Gemeinsame Typen für Kern, Module und Oberfläche.
 *
 * Diese Datei ist der kleinste gemeinsame Nenner: Sie darf nur Typen und reine
 * Hilfsfunktionen ohne Abhängigkeiten enthalten, weil sie sowohl im Server als
 * auch im Browser geladen wird.
 */

/** Zugriffsstufen, aufsteigend sortiert. Jede Stufe schließt die darunter ein. */
export const LEVELS = ['none', 'view', 'comment', 'edit', 'manage'] as const;
/** Rechtestufe in einem Modul: none, view, comment, edit, manage. */
export type Level = (typeof LEVELS)[number];

/** true, wenn `have` mindestens `need` erlaubt. */
export function allows(have: Level, need: Level): boolean {
  return LEVELS.indexOf(have) >= LEVELS.indexOf(need);
}

/** Rollen von VOGELE-Konten. Kunden haben kein Konto, sondern einen Zugang (Guest). */
export type UserRole = 'admin' | 'member';

/** VOGELE-Konto, wie die Oberfläche es sieht. */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

/** Kundenzugang, wie die Oberfläche ihn sieht. */
export interface PublicGuest {
  id: string;
  projectId: string;
  label: string;
  name: string;
  email: string;
  /** Stufe je Modul-ID, z. B. { notes: 'view', approvals: 'comment' } */
  permissions: Record<string, Level>;
  hasPassword: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  /** Im Kundenportal (Anmeldung mit E-Mail und Passwort)? */
  portal: { email: string; hasPassword: boolean; active: boolean } | null;
}

/** Kundenkonto im Kundenportal (sieht alle Projekte, für die es einen Zugang hat) */
export interface PortalClient {
  id: string;
  email: string;
  name: string;
  emailUpdates: boolean;
}

/** Ein Projekt in der Portal-Übersicht */
export interface PortalProject {
  guestId: string;
  slug: string;
  name: string;
  client: string;
  color: string;
  lastVisit: string | null;
  items: { moduleId: string; moduleName: string; label: string; count: number; path?: string }[];
}

/** Wer gerade eine Anfrage stellt. */
export type Principal =
  | { kind: 'user'; id: string; name: string; email: string; role: UserRole }
  | { kind: 'guest'; id: string; name: string; email: string; projectId: string; permissions: Record<string, Level> };

/** Ein Projekt mit Kunde, Farbe und eingeschalteten Modulen. */
export interface Project {
  id: string;
  slug: string;
  name: string;
  client: string;
  color: string;
  description: string;
  archived: boolean;
  createdAt: string;
  modules: string[];
  aiEnabled: boolean;
}

/** Kurzinfo über ein installiertes Modul, wie sie der Kern an die Oberfläche gibt. */
export interface ModuleInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  icon: string;
  /** Kann der Kunde dieses Modul überhaupt sehen? */
  guestCapable: boolean;
  /** Stufen, die für Kundenzugänge sinnvoll sind (z. B. ['view','comment']) */
  guestLevels: Level[];
}

/** Angaben zu einer gespeicherten Datei. */
export interface FileInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  createdAt: string;
  url: string;
}

/** Erzeugt eine zufällige, URL-sichere ID. */
export function newId(bytes = 12): string {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36];
  return s;
}

/** Kleinbuchstaben, Bindestriche, keine Umlaute – für Projekt-Kürzel und Ordnernamen. */
export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'projekt'
  );
}
