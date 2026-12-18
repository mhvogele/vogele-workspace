/**
 * Der Kern als ein Objekt: hält Datenbank, Dienste und die geladenen Module.
 * Routen bekommen dieses Objekt und greifen nur darüber auf alles zu.
 */
import path from 'node:path';
import type { ServerModule, ModuleContext } from '@vw/sdk/server';
import { historyFor } from './history';
import { Presence } from './presence';
import type { Config } from '../config';
import { assertOwnTables, backupDb, migrate, moduleDb, openDb, type Db } from '../db';
import { coreMigrations } from './schema';
import { Auth } from './auth';
import { Audit } from './audit';
import { Events } from './events';
import { FileStore } from './files';
import { Settings } from './settings';
import { AiGateway, defaultFactory, type ClientFactory } from './ai';
import { Mailer, smtpTransport, type MailTransport } from './mail';
import { Notifier } from './notify';
import { Clients, guestPrincipal } from './portal';

/** Ein geladenes Modul mit Definition und eigenem Kontext. */
export interface LoadedModule {
  def: ServerModule;
  ctx: ModuleContext;
}

/** Der Kern: Datenbank, Dienste und Module an einer Stelle. Module sehen davon nur ihren ModuleContext. */
export class Core {
  readonly db: Db;
  readonly dbFile: string;
  readonly auth: Auth;
  /** Wer hat gerade was offen (nur im Speicher) */
  readonly presence: Presence;
  readonly audit: Audit;
  readonly events: Events;
  readonly files: FileStore;
  readonly settings: Settings;
  readonly ai: AiGateway;
  readonly mailer: Mailer;
  readonly notifier: Notifier;
  readonly clients: Clients;
  readonly modules = new Map<string, LoadedModule>();
  /** Migrationen, die bei diesem Start gelaufen sind (für Protokoll und Anzeige) */
  readonly migrated: string[] = [];

  constructor(
    readonly config: Config,
    moduleDefs: ServerModule[],
    opts: { aiFactory?: ClientFactory; dbFile?: string; mailTransport?: MailTransport } = {}
  ) {
    this.dbFile = opts.dbFile ?? path.join(config.dataDir, 'workspace.sqlite');
    this.db = openDb(this.dbFile);
    let backedUp = false;
    const backup = () => {
      if (backedUp) return;
      backedUp = true;
      // Nur sichern, wenn schon ein Kern existiert (also nicht beim allerersten Start)
      const hasCore = this.db.prepare("SELECT 1 FROM _migrations WHERE scope = 'core' LIMIT 1").get();
      if (hasCore) backupDb(this.db, this.dbFile, config.dataDir);
    };
    this.migrated.push(...migrate(this.db, 'core', coreMigrations, backup).map((id) => `core/${id}`));

    this.auth = new Auth(this.db);
    this.presence = new Presence();
    this.audit = new Audit(this.db);
    this.events = new Events((m, e) => this.log(m, e));
    this.files = new FileStore(this.db, config.dataDir);
    this.settings = new Settings(this.db, config.appSecret);
    this.ai = new AiGateway(this.db, this.settings, config.anthropicApiKey, opts.aiFactory ?? defaultFactory, (projectId, kind, usage) =>
      this.audit.write({ projectId, principal: null, moduleId: 'assistant', action: `claude.${kind}`, detail: usage })
    );

    this.mailer = new Mailer(this.settings, config.smtp, opts.mailTransport ?? smtpTransport);
    this.clients = new Clients(this.db, config.publicUrl);
    this.notifier = new Notifier(
      this.db,
      this.mailer,
      config.publicUrl,
      (m, e) => this.log(m, e),
      (projectId, moduleId) => {
        const caps = this.modules.get(moduleId)?.def.guestLevels ?? [];
        return this.clients
          .mailRecipients(projectId)
          .filter((r) => this.auth.level(guestPrincipal(r.guest), projectId, moduleId, caps) !== 'none');
      }
    );

    const seen = new Set<string>();
    for (const def of moduleDefs) {
      if (!/^[a-z][a-z0-9]{1,30}$/.test(def.id)) throw new Error(`Ungültige Modul-ID „${def.id}“`);
      if (seen.has(def.id)) throw new Error(`Modul „${def.id}“ ist doppelt registriert`);
      seen.add(def.id);
      const mdb = moduleDb(this.db, def.id);
      // Migrationen laufen über die geprüfte Modul-DB: fremde Tabellen sind auch hier gesperrt.
      for (const m of def.migrations) for (const stmt of m.sql.split(';')) if (stmt.trim()) mdbCheck(mdb.prefix, stmt, def.id);
      this.migrated.push(...migrate(this.db, `module:${def.id}`, def.migrations, backup).map((id) => `${def.id}/${id}`));
      const ctx: ModuleContext = {
        moduleId: def.id,
        db: mdb,
        files: this.files.forModule(def.id),
        audit: {
          log: (req, action, detail) =>
            this.audit.write({ projectId: req.projectId, principal: req.principal, moduleId: def.id, action, detail })
        },
        events: {
          emit: (event, payload) => this.events.emit(`${def.id}.${event}`, payload),
          on: (event, handler) => this.events.on(event, handler)
        },
        ai: this.ai.service(),
        notify: { send: (input) => this.notifier.send(def.id, input) },
        history: historyFor(this.db, def.id),
        access: {
          level: (principal, projectId) => {
            const on = this.db.prepare('SELECT 1 FROM project_modules WHERE project_id = ? AND module_id = ?').get(projectId, def.id);
            return on ? this.auth.level(principal, projectId, def.id, def.guestLevels) : 'none';
          },
          projects: (principal) => {
            const rows = this.db
              .prepare(
                `SELECT p.id, p.name, p.client FROM projects p JOIN project_modules m ON m.project_id = p.id
              WHERE m.module_id = ? ORDER BY p.name`
              )
              .all(def.id) as { id: string; name: string; client: string }[];
            return rows
              .filter((r) => this.auth.level(principal, r.id, def.id, def.guestLevels) !== 'none')
              .map((r) => ({ id: r.id, name: r.name, client: r.client }));
          }
        },
        settings: {
          get: (key, fallback) => this.settings.get(`module:${def.id}`, key, fallback),
          set: (key, value) => this.settings.set(`module:${def.id}`, key, value)
        },
        publicUrl: config.publicUrl,
        assetsDir: path.join(config.modulesDir, def.id, 'assets'),
        log: (msg, extra) => this.log(`[${def.id}] ${msg}`, extra)
      };
      this.notifier.register(def.id, def.name, def.notifications);
      this.modules.set(def.id, { def, ctx });
    }
  }

  log(msg: string, extra?: object) {
    if (!this.config.testing) console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
  }

  /** Stufen, die Kundenzugänge je Modul bekommen können */
  guestCaps(): Map<string, ServerModule['guestLevels']> {
    return new Map([...this.modules.values()].map((m) => [m.def.id, m.def.guestLevels]));
  }

  /** Läuft täglich: Sitzungen aufräumen, Modul-Wartung (z. B. Löschfristen). */
  async maintenance() {
    this.auth.purgeExpired();
    this.notifier.purgeOld();
    this.clients.purgeExpired();
    for (const m of this.modules.values()) {
      try {
        await m.def.maintenance?.(m.ctx);
      } catch (e) {
        this.log(`Wartung von ${m.def.id} fehlgeschlagen`, { error: String(e) });
      }
    }
  }

  close() {
    this.db.close();
  }
}

function mdbCheck(prefix: string, stmt: string, id: string) {
  try {
    assertOwnTables(stmt, prefix);
  } catch (e) {
    throw new Error(`Migration von Modul „${id}“: ${(e as Error).message}`, { cause: e });
  }
}
