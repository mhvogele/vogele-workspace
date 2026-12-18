/**
 * Sicherheits-Bausteine: Passwörter, Tokens, Verschlüsselung gespeicherter Geheimnisse.
 * Nur Node-Bordmittel (crypto), keine Fremdpakete.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SCRYPT_N = 16384;

/** Passwort-Hash im Format `scrypt$N$salt$hash` (Base64url). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: SCRYPT_N });
  return `scrypt$${SCRYPT_N}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

/** Fester Vergleichs-Hash, damit unbekannte Konten genauso lange brauchen wie falsche Passwörter. */
let dummyHash: string | null = null;

/** Prüft ein Passwort gegen den gespeicherten scrypt-Hash in konstanter Zeit. */
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) {
    dummyHash ??= hashPassword('kein-konto-vorhanden');
    verifyPassword(password, dummyHash);
    return false;
  }
  const [algo, n, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = scryptSync(password, Buffer.from(salt, 'base64url'), expected.length, { N: Number(n) });
  return timingSafeEqual(expected, actual);
}

/** Mindestanforderung an Passwörter: 10 Zeichen. Bewusst einfach, dafür lang. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'Das Passwort braucht mindestens 10 Zeichen.';
  if (pw.length > 200) return 'Das Passwort ist zu lang.';
  return null;
}

/** Zufälliges Token für Links und Sitzungen (32 Byte, Base64url). */
export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** In der Datenbank liegen Tokens nur als SHA-256-Hash. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** SHA-256 als Hex-Text. */
export const sha256 = (data: Buffer | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** AES-256-GCM mit Schlüssel aus APP_SECRET. Ergebnis: `v1.<iv>.<tag>.<daten>` */
export function encryptSecret(plain: string, appSecret: string): string {
  const key = createHash('sha256').update(appSecret).digest();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

/** Entschlüsselt ein mit encryptSecret verschlüsseltes Geheimnis (AES-256-GCM mit APP_SECRET). */
export function decryptSecret(box: string, appSecret: string): string {
  const [v, iv, tag, data] = box.split('.');
  if (v !== 'v1') throw new Error('Unbekanntes Format');
  const key = createHash('sha256').update(appSecret).digest();
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}

/**
 * Einfache Bremse gegen Passwort-Raten: höchstens `max` Fehlversuche je Schlüssel
 * (z. B. IP + E-Mail) in `windowMs`. Im Speicher, reicht für eine Instanz.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private lastSweep = 0;
  /**
   * @param max Fehlversuche je Schlüssel im Zeitfenster
   * @param windowMs Zeitfenster
   * @param maxKeys Obergrenze gemerkter Schlüssel (schützt den Speicher bei vielen erfundenen Schlüsseln)
   */
  constructor(
    private max: number,
    private windowMs: number,
    private maxKeys = 20_000
  ) {}
  /** Lange Schlüssel (z. B. erfundene E-Mails) nur als Prüfsumme merken */
  private k(key: string) {
    return key.length > 200 ? createHash('sha256').update(key).digest('base64url') : key;
  }
  /** Nur lesen: legt nie einen Eintrag an. */
  blocked(key: string, now = Date.now()): boolean {
    const list = this.hits.get(this.k(key));
    if (!list) return false;
    return list.filter((t) => now - t < this.windowMs).length >= this.max;
  }
  fail(key: string, now = Date.now()) {
    this.sweep(now);
    const k = this.k(key);
    const list = (this.hits.get(k) ?? []).filter((t) => now - t < this.windowMs);
    list.push(now);
    this.hits.delete(k); // neu einfügen, damit die Reihenfolge „zuletzt benutzt“ entspricht
    this.hits.set(k, list.slice(-this.max));
    while (this.hits.size > this.maxKeys) this.hits.delete(this.hits.keys().next().value!);
  }
  reset(key: string) {
    this.hits.delete(this.k(key));
  }
  /** Abgelaufene Schlüssel löschen (höchstens einmal pro Minute) */
  sweep(now = Date.now(), force = false) {
    if (!force && now - this.lastSweep < Math.min(60_000, this.windowMs)) return;
    this.lastSweep = now;
    for (const [k, list] of this.hits) if (!list.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
  /** Für Tests und Überwachung */
  get size() {
    return this.hits.size;
  }
}
