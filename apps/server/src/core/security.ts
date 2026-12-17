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

export const sha256 = (data: Buffer | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** AES-256-GCM mit Schlüssel aus APP_SECRET. Ergebnis: `v1.<iv>.<tag>.<daten>` */
export function encryptSecret(plain: string, appSecret: string): string {
  const key = createHash('sha256').update(appSecret).digest();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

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
  constructor(private max: number, private windowMs: number) {}
  blocked(key: string, now = Date.now()): boolean {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    this.hits.set(key, list);
    return list.length >= this.max;
  }
  fail(key: string, now = Date.now()) {
    const list = this.hits.get(key) ?? [];
    list.push(now);
    this.hits.set(key, list);
  }
  reset(key: string) {
    this.hits.delete(key);
  }
}
