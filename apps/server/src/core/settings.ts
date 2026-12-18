/**
 * Einstellungen als Schlüssel/Wert (JSON) je Bereich: 'core' oder Modul-ID.
 * Geheimnisse (z. B. Claude-Schlüssel) werden verschlüsselt abgelegt.
 */
import { all, get, run, type Db } from '../db';
import { decryptSecret, encryptSecret } from './security';

/** Schlüssel-Wert-Einstellungen in der Datenbank (Verwaltung), Geheimnisse verschlüsselt. */
export class Settings {
  constructor(
    private db: Db,
    private appSecret: string
  ) {}
  get<T>(scope: string, key: string, fallback: T): T {
    const row = get<{ value: string }>(this.db, 'SELECT value FROM settings WHERE scope = ? AND key = ?', scope, key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }
  set(scope: string, key: string, value: unknown) {
    run(
      this.db,
      `INSERT INTO settings (scope, key, value) VALUES (?, ?, ?)
      ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
      scope,
      key,
      JSON.stringify(value)
    );
  }
  remove(scope: string, key: string) {
    run(this.db, 'DELETE FROM settings WHERE scope = ? AND key = ?', scope, key);
  }
  getSecret(scope: string, key: string): string {
    const box = this.get<string>(scope, key, '');
    if (!box) return '';
    try {
      return decryptSecret(box, this.appSecret);
    } catch {
      return '';
    }
  }
  setSecret(scope: string, key: string, plain: string) {
    if (!plain) this.remove(scope, key);
    else this.set(scope, key, encryptSecret(plain, this.appSecret));
  }
  list(scope: string): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const r of all<{ key: string; value: string }>(this.db, 'SELECT key, value FROM settings WHERE scope = ?', scope)) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        /* übergehen */
      }
    }
    return out;
  }
}
