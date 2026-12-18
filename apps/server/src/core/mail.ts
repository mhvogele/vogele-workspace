/**
 * E-Mail-Versand über SMTP (z. B. das Postfach bei Mittwald).
 *
 * Zugangsdaten kommen aus den Admin-Einstellungen (Passwort verschlüsselt gespeichert)
 * oder, falls dort nichts steht, aus den Umgebungsvariablen SMTP_HOST, SMTP_PORT,
 * SMTP_USER, SMTP_PASS, SMTP_FROM. Ohne Host ist der Versand aus; Benachrichtigungen
 * erscheinen dann nur im Workspace.
 */
import nodemailer from 'nodemailer';
import type { Settings } from './settings';

/** Eine zu versendende E-Mail. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Zugangsdaten des Postfachs für den Versand. */
export interface SmtpConfig {
  host: string;
  port: number;
  /** true = TLS ab Verbindungsbeginn (Port 465), sonst STARTTLS */
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

/** Versendet eine Nachricht. In Tests durch eine Attrappe ersetzt. */
export type MailTransport = (cfg: SmtpConfig, msg: MailMessage) => Promise<void>;

/** Versand über SMTP mit nodemailer (Port 465 direkt TLS, sonst STARTTLS verpflichtend). */
export const smtpTransport: MailTransport = async (cfg, msg) => {
  const t = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    // Ohne direktes TLS (Port 587) STARTTLS erzwingen, sonst könnte das Postfach-Passwort im Klartext gehen.
    requireTLS: !cfg.secure,
    auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000
  });
  await t.sendMail({ from: cfg.from, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html });
};

/** SMTP aus den Umgebungsvariablen lesen (oder null) */
export function smtpFromEnv(e: NodeJS.ProcessEnv): SmtpConfig | null {
  if (!e.SMTP_HOST) return null;
  const port = Number(e.SMTP_PORT ?? 587);
  return {
    host: e.SMTP_HOST,
    port,
    secure: e.SMTP_SECURE ? e.SMTP_SECURE === 'true' : port === 465,
    user: e.SMTP_USER ?? '',
    pass: e.SMTP_PASS ?? '',
    from: e.SMTP_FROM || e.SMTP_USER || ''
  };
}

/** Versendet E-Mails mit der Konfiguration aus Verwaltung oder Umgebung; ohne Konfiguration abgeschaltet. */
export class Mailer {
  constructor(
    private settings: Settings,
    private envCfg: SmtpConfig | null,
    private transport: MailTransport
  ) {}

  /** Aktuelle Einstellungen (Admin-Einstellungen vor Umgebung) */
  config(): SmtpConfig & { source: 'settings' | 'env' | 'none' } {
    const s = this.settings.get<Partial<SmtpConfig>>('core', 'smtp', {});
    if (s.host) {
      return {
        host: s.host,
        port: s.port ?? 587,
        secure: !!s.secure,
        user: s.user ?? '',
        pass: this.settings.getSecret('core', 'smtp_pass'),
        from: s.from || s.user || '',
        source: 'settings'
      };
    }
    if (this.envCfg?.host) return { ...this.envCfg, source: 'env' };
    return { host: '', port: 587, secure: false, user: '', pass: '', from: '', source: 'none' };
  }

  isEnabled(): boolean {
    const c = this.config();
    return !!c.host && !!c.from;
  }

  async send(msg: MailMessage): Promise<void> {
    const c = this.config();
    if (!c.host || !c.from) throw new Error('E-Mail-Versand ist nicht eingerichtet.');
    await this.transport(c, msg);
  }
}
