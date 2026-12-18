/**
 * Konfiguration aus Umgebungsvariablen. Alle Werte haben sichere Standards für die
 * Entwicklung; im Betrieb werden sie im Container gesetzt (siehe docs/BETRIEB-MITTWALD.md).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { smtpFromEnv, type SmtpConfig } from './core/mail';

/** Laufzeit-Einstellungen des Servers, aus Umgebungsvariablen gelesen. */
export interface Config {
  port: number;
  host: string;
  /** Hier liegen Datenbank, Dateien und Sicherungen. Muss ein persistentes Volume sein. */
  dataDir: string;
  /** Mindestens 32 Zeichen. Verschlüsselt gespeicherte Geheimnisse (z. B. Claude-Schlüssel). */
  appSecret: string;
  /** E-Mail des ersten Admins. Wird nur beim allerersten Start verwendet. */
  adminEmail: string;
  /** Öffentliche Adresse, z. B. https://workspace.vogele.io */
  publicUrl: string;
  /** Cookies nur über HTTPS (im Betrieb immer true) */
  secureCookies: boolean;
  /** Wie viele Proxys vor dem Server stehen (Mittwald: 1). Bestimmt, welcher X-Forwarded-For-Eintrag als Client-IP zählt. */
  trustProxyHops: number;
  /** Maximale Uploadgröße in MB */
  maxUploadMb: number;
  /** Ordner mit der gebauten Oberfläche (apps/web/dist) */
  webDir: string | null;
  /** Ordner mit den Modulen (für mitgelieferte Dateien wie das V-SPACE-Framework) */
  modulesDir: string;
  version: string;
  /** Claude-Schlüssel aus der Umgebung (optional, sonst in den Admin-Einstellungen) */
  anthropicApiKey: string;
  /** E-Mail-Versand aus der Umgebung (SMTP_HOST usw.), sonst in den Admin-Einstellungen */
  smtp: SmtpConfig | null;
  /** Für Tests: Anthropic-Client ersetzen */
  testing: boolean;
}

function readVersion(): string {
  if (process.env.VW_BUILD_VERSION) return process.env.VW_BUILD_VERSION;
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(path.resolve(here, '../../../package.json'), 'utf8'));
    return pkg.version;
  } catch {
    return '0.0.0';
  }
}

/** Liest die Einstellungen aus der Umgebung, prüft sie und ergänzt Vorgaben. `overrides` ersetzt einzelne Werte (Tests). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const cfg: Config = {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '',
    dataDir: path.resolve(env.DATA_DIR ?? './data'),
    appSecret: env.APP_SECRET ?? 'dev-secret-bitte-im-betrieb-ersetzen-0123456789',
    adminEmail: (env.ADMIN_EMAIL ?? '').trim().toLowerCase(),
    publicUrl: (env.PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    secureCookies: (env.PUBLIC_URL ?? '').startsWith('https://'),
    trustProxyHops: Number(env.TRUST_PROXY_HOPS ?? 1),
    maxUploadMb: Number(env.MAX_UPLOAD_MB ?? 50),
    webDir: env.WEB_DIR ?? path.resolve(here, '../../web/dist'),
    modulesDir: env.MODULES_DIR ?? path.resolve(here, '../../../modules'),
    version: readVersion(),
    anthropicApiKey: env.ANTHROPIC_API_KEY ?? '',
    smtp: smtpFromEnv(env),
    testing: false,
    ...overrides
  };
  if (cfg.appSecret.length < 32) throw new Error('APP_SECRET muss mindestens 32 Zeichen lang sein.');
  // Mit dem Entwicklungs-Schlüssel wären gespeicherte Geheimnisse (Claude-Schlüssel) für jeden entschlüsselbar.
  if (cfg.secureCookies && !cfg.testing && cfg.appSecret.startsWith('dev-secret'))
    throw new Error('APP_SECRET fehlt. Im Betrieb (https) ist ein eigener geheimer Schlüssel Pflicht.');
  return cfg;
}
