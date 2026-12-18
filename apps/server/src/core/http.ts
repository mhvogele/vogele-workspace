/**
 * HTTP-Hilfen: Fehlerbehandlung, Prüfung der Eingaben, Anmeldung je Anfrage, Antworten.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError, type FileResponse, type RawResponse } from '@vw/sdk/server';
import type { Principal } from '@vw/sdk/shared';
import type { Core } from './core';
import { SESSION_COOKIE, SESSION_DAYS } from './auth';

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
  }
}

/** Zod-Prüfung mit deutscher Fehlermeldung. */
export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path?.length ? ` (${first.path.join('.')})` : '';
    throw new HttpError(400, `Ungültige Eingabe${where}: ${first?.message ?? ''}`.trim(), 'invalid');
  }
  return r.data;
}

/** Bricht mit 401/403 ab, wenn die Anfrage nicht von einem VOGELE-Konto kommt; gibt sonst das Konto zurück. */
export function requireUser(req: FastifyRequest): Extract<Principal, { kind: 'user' }> {
  const p = req.principal;
  if (!p) throw new HttpError(401, 'Bitte anmelden.', 'unauthenticated');
  if (p.kind !== 'user') throw new HttpError(403, 'Nur für VOGELE-Konten.', 'forbidden');
  return p;
}

/** Wie requireUser, verlangt aber die Rolle Admin. */
export function requireAdmin(req: FastifyRequest) {
  const u = requireUser(req);
  if (u.role !== 'admin') throw new HttpError(403, 'Nur für Admins.', 'forbidden');
  return u;
}

/** Setzt das Sitzungs-Cookie (HttpOnly, SameSite=Lax, bei HTTPS Secure). */
export function setSessionCookie(core: Core, reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: core.config.secureCookies,
    maxAge: SESSION_DAYS * 86400
  });
}
/** Löscht das Sitzungs-Cookie. */
export function clearSessionCookie(core: Core, reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: core.config.secureCookies });
}

/** IP-Adresse der Anfrage (berücksichtigt TRUST_PROXY_HOPS über Fastify). */
export const clientIp = (req: FastifyRequest) => req.ip;
/** Browser-Kennung der Anfrage, leer wenn keine gesendet wurde. */
export const userAgent = (req: FastifyRequest) => String(req.headers['user-agent'] ?? '');

/** Sendet eine Modul-Antwort: JSON, Rohdaten oder eine gespeicherte Datei. */
export async function sendResult(core: Core, reply: FastifyReply, result: unknown) {
  if (result && typeof result === 'object' && (result as RawResponse).kind === 'raw') {
    const r = result as RawResponse;
    reply.status(r.status ?? 200).type(r.contentType);
    for (const [k, v] of Object.entries(r.headers ?? {})) reply.header(k, v);
    return reply.send(r.body);
  }
  if (result && typeof result === 'object' && (result as FileResponse).kind === 'file') {
    const f = result as FileResponse;
    return sendStoredFile(core, reply, f.fileId, f.inline ?? true);
  }
  return reply.send(result ?? { ok: true });
}

/** Liefert eine gespeicherte Datei aus. Inline nur für sichere Typen, sonst als Download, immer mit nosniff. */
export function sendStoredFile(core: Core, reply: FastifyReply, fileId: string, inline: boolean) {
  const row = core.files.row(fileId);
  if (!row) throw new HttpError(404, 'Datei nicht gefunden.');
  const disp = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`;
  // Inline nur, was der Browser sicher anzeigt (Bilder, PDF, reiner Text); alles andere als Download.
  const safeInline = /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain)$/i.test(row.mime);
  reply.header('Content-Disposition', safeInline ? disp : disp.replace('inline', 'attachment'));
  // Zusätzlich sandbox: selbst wenn ein Browser etwas doch ausführen wollte, ohne Skripte und ohne Zugriff auf die Anmeldung.
  // PDF ausgenommen, weil der eingebaute PDF-Betrachter in einer Sandbox nicht startet.
  if (!/^application\/pdf$/i.test(row.mime))
    reply.header('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Cache-Control', 'private, max-age=3600');
  reply.type(row.mime);
  return reply.send(core.files.read(fileId));
}

/** Standard-Richtlinie: keine fremden Server, keine Inline-Skripte, keine Einbettung durch fremde Seiten. */
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";

/** Gemeinsame Hooks: Anmeldung auflösen, Schutz gegen Cross-Site-Anfragen, Fehlerformat, Sicherheits-Header. */
export function installHttpBasics(app: FastifyInstance, core: Core) {
  app.decorateRequest('principal', null);

  app.addHook('onRequest', async (req) => {
    req.principal = core.auth.principal(req.cookies?.[SESSION_COOKIE]);
    // Schreibende API-Aufrufe müssen den Header X-VW tragen. Fremde Seiten können ihn
    // ohne CORS-Freigabe nicht setzen – das verhindert Cross-Site-Request-Forgery.
    if (req.url.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-vw'] !== '1') {
      throw new HttpError(403, 'Anfrage abgelehnt (fehlender Schutz-Header).', 'csrf');
    }
  });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (core.config.secureCookies) reply.header('Strict-Transport-Security', 'max-age=31536000');
    // Oberfläche und API: nur eigene Quellen. Module (V-SPACE) setzen bei Bedarf eine eigene Richtlinie.
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', CSP);
    return payload;
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err?.validation) return reply.status(400).send({ error: 'Ungültige Eingabe.', code: 'invalid' });
    if (err?.code === 'FST_REQ_FILE_TOO_LARGE')
      return reply.status(413).send({ error: `Datei zu groß (höchstens ${core.config.maxUploadMb} MB).`, code: 'too_large' });
    if (err?.code === 'FST_FILES_LIMIT' || err?.code === 'FST_PARTS_LIMIT')
      return reply.status(413).send({ error: 'Zu viele Dateien auf einmal.', code: 'too_many' });
    if (err?.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.status(413).send({ error: 'Die Anfrage ist zu groß.', code: 'too_large' });
    // Übrige Fehler von Fastify (kaputtes JSON, falscher Content-Type …): deutsche Meldung, keine Interna
    if (err?.statusCode && err.statusCode < 500)
      return reply.status(err.statusCode).send({ error: 'Ungültige Anfrage.', code: 'bad_request' });
    core.log('Fehler', { url: req.url, error: String(err?.stack ?? err) });
    return reply.status(500).send({ error: 'Interner Fehler. Bitte später noch einmal versuchen.', code: 'internal' });
  });
}
