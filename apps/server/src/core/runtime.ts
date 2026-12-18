/**
 * Modul-Laufzeit: hängt die Routen jedes Moduls an feste Adressen und prüft vorher
 *
 *   1. Ist das Projekt vorhanden und das Modul darin eingeschaltet?
 *   2. Hat der Anfragende mindestens die verlangte Stufe?
 *   3. Ist der Body gültig (Zod)?
 *
 * Geschützt:  /api/p/:projectId/m/<modul>/<pfad>
 * Öffentlich: /api/public/m/<modul>/<pfad>
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  HttpError,
  type Handler,
  type Level,
  type ModuleRequest,
  type ModuleRouter,
  type PublicHandler,
  type PublicRouter,
  type RouteOptions,
  type UploadedFile,
  type UploadHandler
} from '@vw/sdk/server';
import { allows } from '@vw/sdk/shared';
import { get } from '../db';
import type { Core, LoadedModule } from './core';
import { clientIp, parse, sendResult, userAgent } from './http';
import { RateLimiter } from './security';

/** Ob ein Modul im Projekt eingeschaltet ist. */
export function moduleEnabled(core: Core, projectId: string, moduleId: string) {
  return !!get(core.db, 'SELECT 1 FROM project_modules WHERE project_id = ? AND module_id = ?', projectId, moduleId);
}

/** Hängt die Routen aller Module unter /api/p/:projectId/m/<modul> und /api/public/m/<modul> ein, mit Rechteprüfung, Validierung und Upload-Grenzen. */
export function mountModules(app: FastifyInstance, core: Core) {
  for (const m of core.modules.values()) {
    mountProtected(app, core, m);
    mountPublic(app, core, m);
  }
}

function mountProtected(app: FastifyInstance, core: Core, m: LoadedModule) {
  const base = `/api/p/:projectId/m/${m.def.id}`;

  const guard = (req: FastifyRequest, need: Level): ModuleRequest => {
    const params = req.params as Record<string, string>;
    const projectId = params.projectId;
    if (!req.principal) throw new HttpError(401, 'Bitte anmelden.', 'unauthenticated');
    const project = get<{ archived: number }>(core.db, 'SELECT archived FROM projects WHERE id = ?', projectId);
    if (!project) throw new HttpError(404, 'Projekt nicht gefunden.');
    if (!moduleEnabled(core, projectId, m.def.id)) throw new HttpError(404, 'Dieses Modul ist im Projekt nicht aktiv.');
    const level = core.auth.level(req.principal, projectId, m.def.id, m.def.guestLevels);
    if (level === 'none') throw new HttpError(403, 'Kein Zugriff auf dieses Modul.', 'forbidden');
    if (!allows(level, need)) throw new HttpError(403, 'Dafür fehlt die Berechtigung.', 'forbidden');
    if (project.archived && need !== 'view' && need !== 'manage')
      throw new HttpError(409, 'Das Projekt ist archiviert und kann nicht mehr bearbeitet werden.');
    return {
      projectId,
      principal: req.principal,
      level,
      params,
      query: (req.query ?? {}) as Record<string, string>,
      body: req.body,
      ip: clientIp(req),
      userAgent: userAgent(req)
    };
  };

  const add =
    (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE') => (path: string, opts: RouteOptions<z.ZodTypeAny | undefined>, h: Handler) => {
      app.route({
        method,
        url: base + path,
        handler: async (req, reply) => {
          const mr = guard(req, opts.level);
          if (opts.body) mr.body = parse(opts.body, req.body);
          return sendResult(core, reply, await h(mr));
        }
      });
    };

  const router: ModuleRouter = {
    get: add('GET'),
    delete: add('DELETE'),
    post: add('POST') as any,
    put: add('PUT') as any,
    patch: add('PATCH') as any,
    upload(path: string, opts: { level: Level; accept?: string[]; maxFileMb?: number; maxFiles?: number }, h: UploadHandler) {
      app.post(base + path, async (req, reply) => {
        const mr = guard(req, opts.level);
        if (!req.isMultipart()) throw new HttpError(400, 'Bitte als Datei-Upload senden.');
        const files: UploadedFile[] = [];
        const fields: Record<string, string> = {};
        const maxMb = Math.min(opts.maxFileMb ?? core.config.maxUploadMb, core.config.maxUploadMb);
        const maxFiles = opts.maxFiles ?? 10;
        // Gesamtgrenze je Anfrage: nie mehr als die Server-Grenze plus etwas Luft im Speicher
        const maxTotal = Math.max(maxMb, core.config.maxUploadMb) * 1024 * 1024 * 1.2;
        let total = 0;
        if (uploadBytesInFlight > MAX_UPLOAD_BYTES_IN_FLIGHT)
          throw new HttpError(503, 'Gerade laufen viele Uploads gleichzeitig. Bitte gleich noch einmal versuchen.', 'busy');
        try {
          for await (const part of req.parts({
            limits: { fileSize: maxMb * 1024 * 1024, files: maxFiles, fields: 30, fieldSize: 100_000 }
          })) {
            if (part.type === 'file') {
              // Typ vor dem Einlesen prüfen
              if (opts.accept?.length && !opts.accept.some((a) => matchMime(a, part.mimetype))) {
                part.file.resume();
                throw new HttpError(415, `Dateityp ${part.mimetype} ist hier nicht erlaubt.`);
              }
              let data: Buffer;
              try {
                data = await part.toBuffer();
              } catch (e) {
                if ((e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE')
                  throw new HttpError(413, `${part.filename} ist zu groß (höchstens ${maxMb} MB).`, 'too_large');
                throw e;
              }
              total += data.length;
              uploadBytesInFlight += data.length;
              if (total > maxTotal)
                throw new HttpError(413, `Zu viele Daten auf einmal (höchstens ${core.config.maxUploadMb} MB je Upload).`, 'too_large');
              files.push({ field: part.fieldname, name: part.filename, mime: part.mimetype, data });
            } else {
              fields[part.fieldname] = String(part.value ?? '');
            }
          }
        } catch (e) {
          const code = (e as { code?: string }).code;
          if (code === 'FST_FILES_LIMIT') throw new HttpError(413, `Zu viele Dateien auf einmal (höchstens ${maxFiles}).`, 'too_large');
          if (code === 'FST_REQ_FILE_TOO_LARGE') throw new HttpError(413, `Eine Datei ist zu groß (höchstens ${maxMb} MB).`, 'too_large');
          if (code === 'FST_PARTS_LIMIT' || code === 'FST_FIELDS_LIMIT')
            throw new HttpError(413, 'Zu viele Angaben im Upload.', 'too_large');
          uploadBytesInFlight -= total;
          throw e;
        }
        mr.body = fields;
        try {
          return sendResult(core, reply, await h(mr as ModuleRequest<Record<string, string>>, files));
        } finally {
          uploadBytesInFlight -= total;
        }
      });
    }
  };
  m.def.routes?.(router, m.ctx);
}

/** Wie viele hochgeladene Bytes gleichzeitig im Speicher liegen dürfen (alle Anfragen zusammen) */
export const MAX_UPLOAD_BYTES_IN_FLIGHT = 300 * 1024 * 1024;
let uploadBytesInFlight = 0;

/** Höchstzahl öffentlicher POST-Anfragen je IP und Route in 10 Minuten. */
export const PUBLIC_POST_LIMIT = 30;

function mountPublic(app: FastifyInstance, core: Core, m: LoadedModule) {
  if (!m.def.publicRoutes) return;
  const base = `/api/public/m/${m.def.id}`;
  const publicLimiter = new RateLimiter(PUBLIC_POST_LIMIT, 10 * 60_000);
  const toReq = (req: FastifyRequest) => ({
    params: req.params as Record<string, string>,
    query: (req.query ?? {}) as Record<string, string>,
    body: req.body,
    ip: clientIp(req),
    userAgent: userAgent(req)
  });
  const router: PublicRouter = {
    get(path: string, h: PublicHandler) {
      app.get(base + path, async (req, reply) => sendResult(core, reply, await h(toReq(req))));
    },
    post(path: string, opts: { body?: z.ZodTypeAny }, h: PublicHandler) {
      app.post(base + path, async (req, reply) => {
        const r = toReq(req);
        // Öffentliche Formulare und Passwortabfragen bremsen: je IP und Route höchstens 30 Anfragen in 10 Minuten.
        const key = `${r.ip}|${base}${path}`;
        if (publicLimiter.blocked(key)) throw new HttpError(429, 'Zu viele Anfragen. Bitte später erneut versuchen.', 'rate');
        publicLimiter.fail(key);
        if (opts.body) r.body = parse(opts.body, req.body);
        return sendResult(core, reply, await h(r));
      });
    }
  };
  m.def.publicRoutes(router, m.ctx);
}

/** Prüft einen MIME-Typ gegen ein Muster wie `image/*`. */
export function matchMime(pattern: string, mime: string) {
  if (pattern.endsWith('/*')) return mime.startsWith(pattern.slice(0, -1));
  return pattern === mime;
}
