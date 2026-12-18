/**
 * Oberflächen-Vertrag für Module.
 *
 * Jedes Modul liefert eine `WebModule`-Beschreibung. Die Shell (apps/web) zeigt
 * daraus einen Reiter im Projekt und hängt öffentliche Seiten (z. B. Fragebogen-Links)
 * an eigene Adressen. Module sprechen nur über `api` mit ihrem Server-Teil.
 */
import type { ComponentType } from 'react';
import type { Level, Principal, Project, PublicGuest } from './shared';

export type { Level, Principal, Project } from './shared';

/** API-Zugriff für eine Modul-Oberfläche (Pfade relativ zum Modul). */
export interface ApiClient {
  get<T = any>(path: string): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  put<T = any>(path: string, body?: unknown): Promise<T>;
  patch<T = any>(path: string, body?: unknown): Promise<T>;
  del<T = any>(path: string): Promise<T>;
  upload<T = any>(path: string, files: File[], fields?: Record<string, string>): Promise<T>;
  /** Volle URL zu einem Pfad (für Links, iframes, Downloads) */
  url(path: string): string;
}

/** Was eine Modul-Oberfläche vom Rahmen bekommt. */
export interface ModuleViewProps {
  project: Project;
  principal: Principal;
  /** Stufe des Nutzers in diesem Modul */
  level: Level;
  /** API mit Basis `/api/p/<projectId>/m/<moduleId>` */
  api: ApiClient;
  /** Unterpfad innerhalb des Moduls (nach `/p/<slug>/<moduleId>/`) */
  subpath: string;
  navigate(subpath: string): void;
  /** Ist Claude in diesem Projekt verfügbar? */
  aiEnabled: boolean;
  toast(msg: string): void;
  /**
   * Anwesenheit melden: „ich habe <resource> offen“ (z. B. 'note:abc'; das Modul-Präfix ergänzt die Shell).
   * Gibt zurück, wer sonst gerade da ist. Mit `leave` abmelden.
   */
  presence(resource: string, opts?: { editing?: boolean; leave?: boolean }): Promise<PresenceViewer[]>;
  /**
   * Kundenzugänge des Projekts (nur für VOGELE mit Verwaltungsrecht, sonst undefined).
   * Damit kann ein Modul z. B. eine Freigabe direkt an einen Kunden schicken.
   */
  guests?: GuestTools;
}

/** Kundenzugänge aus Sicht eines Moduls */
export interface GuestTools {
  list(): Promise<PublicGuest[]>;
  create(input: {
    label: string;
    name?: string;
    email?: string;
    permissions: Record<string, Level>;
  }): Promise<{ guest: PublicGuest; link: string }>;
  /** Rechte ändern (nur die genannten Module, die übrigen bleiben) */
  setPermissions(id: string, permissions: Record<string, Level>): Promise<PublicGuest>;
  /** Neuer Link; der alte Link dieses Zugangs wird ungültig */
  renewLink(id: string): Promise<string>;
  /**
   * Link, der nach dem Öffnen direkt an eine Stelle im Projekt führt,
   * z. B. deepLink(link, 'approvals/abc123')
   */
  deepLink(link: string, target: string): string;
}

/** Eine andere Person, die gerade denselben Datensatz offen hat. */
export interface PresenceViewer {
  key: string;
  name: string;
  kind: 'user' | 'guest';
  editing: boolean;
  since: string;
}

/** Was eine öffentliche Modul-Seite (ohne Anmeldung) bekommt. */
export interface PublicViewProps {
  /** API mit Basis `/api/public/m/<moduleId>` */
  api: ApiClient;
  params: Record<string, string>;
}

/** Definition einer Modul-Oberfläche. */
export interface WebModule {
  id: string;
  name: string;
  icon: string;
  View: ComponentType<ModuleViewProps>;
  /** Öffentliche Seiten, erreichbar unter `/o/<moduleId>/<path>` ohne Anmeldung */
  /** `bare`: ohne VOGELE-Kopf und schmalen Rahmen (die Seite bringt ihr eigenes Layout mit) */
  publicPages?: { path: string; View: ComponentType<PublicViewProps>; bare?: boolean }[];
}

/** Hilfe für typsichere Modul-Oberflächen. */
export const defineWebModule = (m: WebModule): WebModule => m;
