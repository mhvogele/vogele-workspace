/**
 * Oberflächen-Vertrag für Module.
 *
 * Jedes Modul liefert eine `WebModule`-Beschreibung. Die Shell (apps/web) zeigt
 * daraus einen Reiter im Projekt und hängt öffentliche Seiten (z. B. Fragebogen-Links)
 * an eigene Adressen. Module sprechen nur über `api` mit ihrem Server-Teil.
 */
import type { ComponentType } from 'react';
import type { Level, Principal, Project } from './shared';

export type { Level, Principal, Project } from './shared';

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
}

/** Eine andere Person, die gerade denselben Datensatz offen hat. */
export interface PresenceViewer { key: string; name: string; kind: 'user' | 'guest'; editing: boolean; since: string }

export interface PublicViewProps {
  /** API mit Basis `/api/public/m/<moduleId>` */
  api: ApiClient;
  params: Record<string, string>;
}

export interface WebModule {
  id: string;
  name: string;
  icon: string;
  View: ComponentType<ModuleViewProps>;
  /** Öffentliche Seiten, erreichbar unter `/o/<moduleId>/<path>` ohne Anmeldung */
  publicPages?: { path: string; View: ComponentType<PublicViewProps> }[];
}

export const defineWebModule = (m: WebModule): WebModule => m;
