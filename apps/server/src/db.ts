/**
 * Datenbank: SQLite über das in Node eingebaute `node:sqlite` (keine nativen Pakete,
 * kein Datenbankserver). Eine Datei unter DATA_DIR/workspace.sqlite.
 *
 * Migrationen: Kern und jedes Modul haben eigene, nummerierte Migrationen. Welche schon
 * gelaufen sind, steht in `_migrations`. Vor jeder neuen Migration wird die Datenbank
 * gesichert (DATA_DIR/backups/vor-update-<zeit>.sqlite).
 */
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Migration, ModuleDb } from '@vw/sdk/server';

// node:sqlite meldet sich als „experimentell“. Die Warnung ist hier nur Lärm.
const origEmit = process.emitWarning;
process.emitWarning = ((w: any, ...rest: any[]) => {
  if (String(w?.message ?? w).includes('SQLite')) return;
  return (origEmit as any).call(process, w, ...rest);
}) as any;

/** Die SQLite-Datenbank (node:sqlite). */
export type Db = DatabaseSync;

/** Öffnet die Datenbank mit WAL und Fremdschlüsseln. */
export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    scope TEXT NOT NULL, id TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (scope, id))`);
  // Prüfsumme je Migration (ab 0.2): erkennt nachträglich geänderte, schon ausgelieferte Migrationen
  const cols = all<{ name: string }>(db, 'PRAGMA table_info(_migrations)').map((c) => c.name);
  if (!cols.includes('sha256')) db.exec('ALTER TABLE _migrations ADD COLUMN sha256 TEXT');
  return db;
}

/** Wandelt Zeilen von node:sqlite (Null-Prototyp) in normale Objekte. */
const plain = <T>(row: unknown): T => (row ? { ...(row as object) } : row) as T;

/** Führt eine Anweisung ohne Ergebnis aus. */
export function run(db: Db, sql: string, ...params: unknown[]) {
  const r = db.prepare(sql).run(...(params as any[]));
  return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
}
/** Liest eine Zeile (oder undefined). */
export function get<T = any>(db: Db, sql: string, ...params: unknown[]): T | undefined {
  return plain<T>(db.prepare(sql).get(...(params as any[])));
}
/** Liest alle Zeilen. */
export function all<T = any>(db: Db, sql: string, ...params: unknown[]): T[] {
  return db
    .prepare(sql)
    .all(...(params as any[]))
    .map((r) => plain<T>(r));
}

let txDepth = 0;
/** Führt `fn` in einer Transaktion aus; bei einem Fehler wird alles zurückgerollt. */
export function tx<T>(db: Db, fn: () => T): T {
  if (txDepth > 0) return fn();
  txDepth++;
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    txDepth--;
  }
}

/**
 * Führt ausstehende Migrationen eines Bereichs aus. Gibt die IDs der neu gelaufenen zurück.
 * `backupFile` wird vor der ersten neuen Migration angelegt (nur wenn die DB schon Daten hat).
 */
export function migrate(db: Db, scope: string, migrations: Migration[], backup?: () => void): string[] {
  const rows = all<{ id: string; sha256: string | null }>(db, 'SELECT id, sha256 FROM _migrations WHERE scope = ?', scope);
  const done = new Set(rows.map((r) => r.id));
  // Bereits gelaufene Migrationen dürfen sich nie ändern – sonst passt die Datenbank nicht mehr zum Code.
  for (const r of rows) {
    const m = migrations.find((x) => x.id === r.id);
    if (!m) continue;
    if (!r.sha256) run(db, 'UPDATE _migrations SET sha256 = ? WHERE scope = ? AND id = ?', sqlHash(m.sql), scope, r.id);
    else if (r.sha256 !== sqlHash(m.sql)) {
      throw new Error(
        `Migration ${scope}/${r.id} wurde nach dem Ausliefern geändert. Bitte die Änderung zurücknehmen und als neue Migration anhängen.`
      );
    }
  }
  const todo = migrations.filter((m) => !done.has(m.id));
  if (!todo.length) return [];
  backup?.();
  for (const m of todo) {
    tx(db, () => {
      db.exec(m.sql);
      run(
        db,
        'INSERT INTO _migrations (scope, id, applied_at, sha256) VALUES (?, ?, ?, ?)',
        scope,
        m.id,
        new Date().toISOString(),
        sqlHash(m.sql)
      );
    });
  }
  return todo.map((m) => m.id);
}

/** Prüfsumme einer Migration; Leerraum am Rand zählt nicht. */
const sqlHash = (sql: string) => createHash('sha256').update(sql.trim()).digest('hex');

/** Sicherung der Datenbankdatei vor einem Update. */
export function backupDb(db: Db, file: string, dataDir: string): string | null {
  if (file === ':memory:' || !existsSync(file)) return null;
  const dir = path.join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true });
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const target = path.join(dir, `vor-update-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
  copyFileSync(file, target);
  return target;
}

// ---------------------------------------------------------------------------
// Modul-Datenbank: nur eigene Tabellen
// ---------------------------------------------------------------------------

/** Tabellennamen nach FROM/JOIN/INTO/UPDATE/TABLE/INDEX … ON herausziehen. */
const TABLE_REF = /\b(?:from|join|into|update|references|table(?:\s+if\s+(?:not\s+)?exists)?)\s+["`[]?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
const INDEX_REF = /\bindex\s+(?:if\s+not\s+exists\s+)?["`[]?[a-zA-Z0-9_]+["`\]]?\s+on\s+["`[]?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
/** Trigger: „BEFORE UPDATE ON tabelle“ – das Ziel nach ON prüfen */
const TRIGGER_REF =
  /\b(?:before|after|instead\s+of)\s+(?:insert|update|delete)(?:\s+of\s+[a-zA-Z0-9_,\s]+?)?\s+on\s+["`[]?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
const SQL_WORDS = new Set(['on', 'select', 'conflict', 'delete', 'update', 'set', 'where', 'values', 'json_each', 'json_tree', 'excluded']);

/** Prüft, dass ein SQL-Befehl nur Tabellen mit dem erlaubten Präfix anfasst. */
export function assertOwnTables(sql: string, prefix: string): void {
  const cleaned = sql.replace(/'(?:[^']|'')*'/g, "''"); // Texte in Anführungszeichen ignorieren
  for (const m of [...cleaned.matchAll(TABLE_REF), ...cleaned.matchAll(INDEX_REF), ...cleaned.matchAll(TRIGGER_REF)]) {
    const name = m[1].toLowerCase();
    if (SQL_WORDS.has(name)) continue;
    if (!name.startsWith(prefix)) {
      throw new Error(`Modul-Zugriff auf fremde Tabelle „${m[1]}“ verweigert (erlaubt: ${prefix}*)`);
    }
  }
}

/** Datenbankzugriff für ein Modul: nur Tabellen mit dem Präfix m_<modul>_. */
export function moduleDb(db: Db, moduleId: string): ModuleDb {
  const prefix = `m_${moduleId.replace(/-/g, '_')}_`;
  const check = (sql: string) => assertOwnTables(sql, prefix);
  return {
    prefix,
    run: (sql, ...p) => {
      check(sql);
      const r = run(db, sql, ...p);
      return { changes: r.changes };
    },
    get: (sql, ...p) => {
      check(sql);
      return get(db, sql, ...p);
    },
    all: (sql, ...p) => {
      check(sql);
      return all(db, sql, ...p);
    },
    tx: (fn) => tx(db, fn)
  };
}
