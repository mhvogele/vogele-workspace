/**
 * Server-Vertrag für Module.
 *
 * Ein Modul ist ein eigenständiges Paket unter `modules/<id>/`. Es spricht mit dem
 * Kern ausschließlich über die Schnittstellen in dieser Datei:
 *
 *  - eigene Tabellen (Präfix `m_<id>_`), über `ctx.db` – fremde Tabellen sind gesperrt
 *  - eigene HTTP-Routen unter `/api/p/:projectId/m/<id>/…` (geschützt) und
 *    `/api/public/m/<id>/…` (öffentlich, z. B. Fragebogen-Links)
 *  - Dateien über `ctx.files`, Protokoll über `ctx.audit`, Ereignisse über `ctx.events`
 *  - Claude über `ctx.ai` (nur wenn im Workspace und im Projekt eingeschaltet)
 *
 * So bleibt jedes Modul austauschbar und könnte später als eigener Dienst laufen:
 * Die Routen bleiben gleich, nur `ctx` würde dann über das Netz statt im Prozess bedient.
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { z } from 'zod';
import type { FileInfo, Level, Principal } from './shared';

export type { Level, Principal, FileInfo } from './shared';

/** Fehler mit HTTP-Status. Die Meldung wird dem Nutzer angezeigt, also verständlich auf Deutsch. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string
  ) {
    super(message);
  }
}

/** Fehler 400 mit deutscher Meldung (ungültige Eingabe). */
export const badRequest = (msg: string) => new HttpError(400, msg, 'bad_request');
/** Fehler 404 mit deutscher Meldung. */
export const notFound = (msg = 'Nicht gefunden.') => new HttpError(404, msg, 'not_found');
/** Fehler 403 mit deutscher Meldung. */
export const forbidden = (msg = 'Dafür fehlt die Berechtigung.') => new HttpError(403, msg, 'forbidden');
/** Fehler 409 mit deutscher Meldung (z. B. veralteter Stand). */
export const conflict = (msg: string) => new HttpError(409, msg, 'conflict');

/**
 * Schutz gegen stilles Überschreiben (optimistische Sperre).
 * Der Client schickt beim Speichern den Stand mit, den er geladen hat (`baseUpdatedAt`).
 * Hat inzwischen jemand anderes gespeichert, gibt es 409 mit Name und Zeit.
 * Fehlt `baseUpdatedAt`, wird nicht geprüft (z. B. Skripte, die bewusst überschreiben).
 */
export function assertFresh(baseUpdatedAt: string | undefined, current: { updatedAt: string; updatedByName?: string | null }) {
  if (baseUpdatedAt === undefined || baseUpdatedAt === current.updatedAt) return;
  const when = new Date(current.updatedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });
  const by = current.updatedByName ? `${current.updatedByName} hat` : 'Jemand hat';
  throw new HttpError(409, `${by} das inzwischen geändert (${when}). Bitte neu laden, deine Änderungen vorher sichern.`, 'stale');
}

/**
 * Neuer Zeitstempel, der garantiert nach `prev` liegt. So erkennt `assertFresh`
 * auch zwei Speicherungen in derselben Millisekunde.
 */
export function nextStamp(prev?: string | null): string {
  const now = Date.now();
  const before = prev ? Date.parse(prev) : 0;
  return new Date(Math.max(now, before + 1)).toISOString();
}

/** Antwort, die nicht als JSON verschickt wird (HTML, ZIP, CSV …). */
export interface RawResponse {
  kind: 'raw';
  status?: number;
  contentType: string;
  body: string | Buffer | Uint8Array;
  headers?: Record<string, string>;
}
/** Antwort ohne JSON (HTML, ZIP, Weiterleitung) mit Typ, Kopfzeilen und Status. */
export const raw = (body: RawResponse['body'], contentType: string, headers?: Record<string, string>, status?: number): RawResponse => ({
  kind: 'raw',
  body,
  contentType,
  headers,
  status
});

/** Antwort mit einer gespeicherten Datei des Moduls. */
export interface FileResponse {
  kind: 'file';
  fileId: string;
  /** true = im Browser anzeigen, false = herunterladen */
  inline?: boolean;
}
/** Antwort mit einer gespeicherten Datei. */
export const sendFile = (fileId: string, inline = true): FileResponse => ({ kind: 'file', fileId, inline });

/** Was jede Modul-Anfrage enthält: geprüfter Body, Parameter, Query. */
export interface RequestBase<B = any> {
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  body: B;
  ip: string;
  userAgent: string;
}

/** Anfrage auf eine geschützte Modul-Route. */
export interface ModuleRequest<B = any> extends RequestBase<B> {
  projectId: string;
  principal: Principal;
  /** Tatsächliche Stufe des Anfragenden in diesem Modul dieses Projekts */
  level: Level;
}

/** Eine hochgeladene Datei (schon gegen Typ und Größe geprüft). */
export interface UploadedFile {
  field: string;
  name: string;
  mime: string;
  data: Buffer;
}

/** Routen-Funktion eines Moduls. */
export type Handler<B = any> = (req: ModuleRequest<B>) => unknown | Promise<unknown>;
/** Routen-Funktion für Datei-Uploads. */
export type UploadHandler = (req: ModuleRequest<Record<string, string>>, files: UploadedFile[]) => unknown | Promise<unknown>;
/** Routen-Funktion für öffentliche Routen (ohne Anmeldung). */
export type PublicHandler<B = any> = (req: RequestBase<B>) => unknown | Promise<unknown>;

/** Optionen einer Modul-Route: nötige Stufe und Body-Schema. */
export interface RouteOptions<S extends z.ZodTypeAny | undefined = undefined> {
  /** Mindeststufe. `manage` heißt: nur VOGELE-Konten mit Projektzugriff. */
  level: Level;
  /** Optionales Zod-Schema für den Body; ungültige Daten werden mit 400 abgelehnt. */
  body?: S;
}

/** Registriert geschützte Routen eines Moduls (unter /api/p/:projectId/m/<modul>). */
export interface ModuleRouter {
  get(path: string, opts: RouteOptions, h: Handler): void;
  delete(path: string, opts: RouteOptions, h: Handler): void;
  post<S extends z.ZodTypeAny | undefined = undefined>(
    path: string,
    opts: RouteOptions<S>,
    h: Handler<S extends z.ZodTypeAny ? z.infer<S> : any>
  ): void;
  put<S extends z.ZodTypeAny | undefined = undefined>(
    path: string,
    opts: RouteOptions<S>,
    h: Handler<S extends z.ZodTypeAny ? z.infer<S> : any>
  ): void;
  patch<S extends z.ZodTypeAny | undefined = undefined>(
    path: string,
    opts: RouteOptions<S>,
    h: Handler<S extends z.ZodTypeAny ? z.infer<S> : any>
  ): void;
  /** Datei-Upload (multipart/form-data). Größenlimit kommt aus der Kern-Konfiguration. */
  /**
   * Datei-Upload. `maxFileMb` (Standard: Server-Grenze) und `maxFiles` (Standard 10) werden schon beim
   * Empfang geprüft, ebenso der Dateityp: zu große oder falsche Dateien landen nie ganz im Speicher.
   */
  upload(path: string, opts: { level: Level; accept?: string[]; maxFileMb?: number; maxFiles?: number }, h: UploadHandler): void;
}

/** Registriert öffentliche Routen eines Moduls (unter /api/public/m/<modul>). */
export interface PublicRouter {
  get(path: string, h: PublicHandler): void;
  post<S extends z.ZodTypeAny | undefined = undefined>(
    path: string,
    opts: { body?: S },
    h: PublicHandler<S extends z.ZodTypeAny ? z.infer<S> : any>
  ): void;
}

/** Datenbankzugriff eines Moduls. Nur Tabellen mit dem eigenen Präfix sind erlaubt. */
export interface ModuleDb {
  /** Präfix der eigenen Tabellen, z. B. `m_notes_` */
  readonly prefix: string;
  run(sql: string, ...params: unknown[]): { changes: number };
  get<T = any>(sql: string, ...params: unknown[]): T | undefined;
  all<T = any>(sql: string, ...params: unknown[]): T[];
  /** Führt `fn` in einer Transaktion aus. */
  tx<T>(fn: () => T): T;
}

/** Dateien des Moduls speichern, lesen, löschen. */
export interface FileService {
  save(input: { projectId: string; name: string; mime: string; data: Buffer | Uint8Array; createdBy: string }): FileInfo;
  info(fileId: string): FileInfo | null;
  /** Projekt der Datei (null, wenn sie nicht zu diesem Modul gehört) */
  projectOf(fileId: string): string | null;
  read(fileId: string): Buffer;
  remove(fileId: string): void;
}

/** Einträge ins Prüfprotokoll schreiben. */
export interface AuditService {
  /** Schreibt einen Eintrag ins Projektprotokoll. */
  log(req: { projectId: string; principal: Principal | null }, action: string, detail?: Record<string, unknown>): void;
}

/** Ereignisse zwischen Modulen und Kern. */
export interface EventBus {
  emit(event: string, payload: Record<string, unknown>): void;
  on(event: string, handler: (payload: Record<string, unknown>) => void): void;
}

/** Eine Art von Benachrichtigung, die ein Modul verschicken kann. Jede Person stellt selbst ein, ob sie sie bekommt. */
export interface NotificationType {
  /** Kurz, eindeutig im Modul, z. B. 'decided' */
  type: string;
  /** Für die Einstellungen, z. B. „Freigabe entschieden“ */
  label: string;
  /** Kommt standardmäßig auch per E-Mail? (Im Workspace kommt sie immer, wenn nicht abgeschaltet.) */
  email?: boolean;
}

/** Eine Benachrichtigung: Projekt, Art, Text, Ziel und wer sie ausgelöst hat. */
export interface NotifyInput {
  projectId: string;
  /** Eine der Arten aus `ServerModule.notifications` */
  type: string;
  /** Eine Zeile, z. B. „Logo-Entwurf wurde freigegeben“ */
  title: string;
  /** Optionaler Zusatz (reiner Text) */
  body?: string;
  /** Ziel innerhalb des Moduls, z. B. '?ziel=abc'. Wird zu /p/<projekt>/<modul><path>. */
  path?: string;
  /** Wer es ausgelöst hat. Eine VOGELE-Person bekommt ihre eigene Benachrichtigung nicht. */
  actor?: Principal | null;
  /**
   * Gleiche Schlüssel innerhalb einer Stunde werden zusammengefasst (z. B. viele Text-Änderungen
   * am selben Block). Dann gibt es keine zweite E-Mail.
   */
  groupKey?: string;
  /**
   * Auch Kunden im Kundenportal per E-Mail informieren (nur wer das Modul sehen darf und
   * E-Mails nicht abgeschaltet hat). Für Dinge, die der Kunde ansehen oder erledigen soll.
   */
  clients?: boolean;
}

/** Benachrichtigungen an VOGELE-Personen (und optional Kunden) senden. */
export interface NotifyService {
  /** Benachrichtigt alle VOGELE-Personen mit Zugriff auf das Projekt (nach ihren Einstellungen). Wirft nie. */
  send(input: NotifyInput): void;
}

/** Eine Zeile im Kundenportal, z. B. „2 Entwürfe warten auf Freigabe“ */
export interface PortalItem {
  label: string;
  /** 0 = nichts Neues (die Zeile wird dann nicht angezeigt) */
  count: number;
  /** Ziel im Modul, z. B. '/abc' */
  path?: string;
}

/** Zugang zu Claude (nur, wenn global und im Projekt eingeschaltet). */
export interface AiService {
  /** Ist Claude im Workspace und in diesem Projekt eingeschaltet und ein Schlüssel hinterlegt? */
  isEnabled(projectId: string): boolean;
  /** Freitext-Antwort. Wirft 409, wenn Claude aus ist. */
  text(input: { projectId: string; system: string; prompt: string; maxTokens?: number }): Promise<string>;
  /** Strukturierte Antwort nach Zod-Schema. Wirft 409, wenn Claude aus ist. */
  json<S extends z.ZodTypeAny>(input: {
    projectId: string;
    system: string;
    prompt: string;
    schema: S;
    maxTokens?: number;
  }): Promise<z.infer<S>>;
}

/** Einstellungen eines Moduls je Projekt. */
export interface ModuleSettings {
  get<T = unknown>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

/** Eine gespeicherte Fassung eines Datensatzes. */
export interface Revision<T = unknown> {
  id: string;
  entityId: string;
  data: T;
  byName: string;
  createdAt: string;
  /** Kurze Beschreibung, z. B. „Wiederhergestellt aus Fassung vom …“ */
  note: string;
}

/**
 * Verlauf je Modul. `kind` unterscheidet Arten von Datensätzen (z. B. 'note', 'block').
 * Pro Datensatz werden höchstens `HISTORY_LIMIT` Fassungen behalten.
 */
export interface HistoryService {
  record(input: { projectId: string; kind: string; entityId: string; data: unknown; byName: string; note?: string }): void;
  list(projectId: string, kind: string, entityId: string): Omit<Revision, 'data'>[];
  get<T = unknown>(projectId: string, kind: string, entityId: string, revisionId: string): Revision<T> | undefined;
  /** Alle Fassungen eines Datensatzes löschen (beim endgültigen Löschen) */
  drop(projectId: string, kind: string, entityId: string): void;
}

/** So viele Fassungen bleiben je Datensatz erhalten. */
export const HISTORY_LIMIT = 50;

/** Alles, was ein Modul vom Kern bekommt. Mehr nicht: Module importieren nie aus apps/server. */
export interface ModuleContext {
  readonly moduleId: string;
  readonly db: ModuleDb;
  readonly files: FileService;
  readonly audit: AuditService;
  readonly events: EventBus;
  readonly ai: AiService;
  /** Benachrichtigungen im Workspace und per E-Mail */
  readonly notify: NotifyService;
  readonly settings: ModuleSettings;
  /** Verlauf: frühere Fassungen von Datensätzen speichern und wiederherstellen */
  readonly history: HistoryService;
  /**
   * Rechte in einem anderen Projekt prüfen (z. B. Vorlage aus Projekt X übernehmen).
   * Liefert 'none', wenn das Modul dort nicht eingeschaltet ist.
   */
  readonly access: {
    level(principal: Principal, projectId: string): Level;
    /** Projekte, in denen dieses Modul an ist und die Person mindestens Leserecht hat (z. B. zur Auswahl einer Vorlage) */
    projects(principal: Principal): { id: string; name: string; client: string }[];
  };
  /** Öffentliche Basis-URL des Workspace, z. B. https://workspace.vogele.io */
  readonly publicUrl: string;
  /** Datei-Pfad für feste, mitgelieferte Dateien des Moduls (nur lesen) */
  readonly assetsDir: string;
  log(msg: string, extra?: Record<string, unknown>): void;
}

/** Eine Datenbank-Migration eines Moduls (nur Tabellen mit Präfix m_<modul>_). */
export interface Migration {
  /** Eindeutig und unveränderlich, z. B. '001-start'. Bereits gelaufene Migrationen nie ändern. */
  id: string;
  sql: string;
}

/** Definition eines Server-Moduls: Kennung, Migrationen, Routen, Rechte, Benachrichtigungen. */
export interface ServerModule {
  id: string;
  name: string;
  version: string;
  description: string;
  /** Ein Wort für das Symbol in der Oberfläche */
  icon: string;
  /** Stufen, die Kundenzugänge bekommen können. Leer = Modul ist nur für VOGELE. */
  guestLevels: Level[];
  migrations: Migration[];
  /** Arten von Benachrichtigungen, die dieses Modul verschickt */
  notifications?: NotificationType[];
  routes?(r: ModuleRouter, ctx: ModuleContext): void;
  publicRoutes?(r: PublicRouter, ctx: ModuleContext): void;
  /** Wird aufgerufen, bevor ein Projekt endgültig gelöscht wird. Dateien löscht der Kern. */
  onProjectDelete?(projectId: string, ctx: ModuleContext): void;
  /** Läuft einmal täglich (z. B. Löschfristen). */
  maintenance?(ctx: ModuleContext): void | Promise<void>;
  /**
   * Darf diese Person eine Datei des Moduls über `/api/files/:id` abrufen?
   * Ohne Angabe reicht Lesezugriff auf das Modul. Module mit unsichtbaren Inhalten
   * (z. B. nicht freigeschaltete Präsentationen) schränken hier weiter ein.
   */
  canReadFile?(fileId: string, principal: Principal, ctx: ModuleContext): boolean;
  /**
   * Was ist für diesen Kunden neu oder offen? Für die Übersicht im Kundenportal.
   * `since` ist der letzte Besuch (null = noch nie da). Nur Dinge, die dieser Zugang sehen darf.
   */
  portalSummary?(input: { projectId: string; principal: Principal; since: string | null }, ctx: ModuleContext): PortalItem[];
  /** Kurze Zusammenfassung für den Claude-Assistenten (was liegt in diesem Projekt?) */
  assistantContext?(projectId: string, ctx: ModuleContext): string;
}

/** Hilfsfunktion, damit Module typsicher definiert werden. */
export const defineServerModule = (m: ServerModule): ServerModule => m;

// ---- Kleine Sicherheits-Helfer für Module (nur Node) --------------------------------

/** Zufälliges, URL-taugliches Token (Standard 24 Byte ≈ 32 Zeichen). */
export const secureToken = (bytes = 24) => randomBytes(bytes).toString('base64url');

/** SHA-256 als Hex, z. B. für Prüfsummen von Dateien. */
export const sha256Hex = (data: string | Buffer | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** Passwort für einen Link hashen (scrypt, mit Salz). */
export function hashSecret(secret: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(secret, salt, 32, { N: 16384 });
  return `s1$${salt.toString('base64')}$${hash.toString('base64')}`;
}

/** Passwort gegen einen Hash aus `hashSecret` prüfen (zeitkonstant). */
export function checkSecret(secret: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [v, salt, hash] = stored.split('$');
  if (v !== 's1' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(secret, Buffer.from(salt, 'base64'), want.length, { N: 16384 });
  return timingSafeEqual(want, got);
}
