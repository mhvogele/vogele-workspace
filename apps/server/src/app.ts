/**
 * Baut die Fastify-Anwendung. Wird vom Start (index.ts) und von den Tests benutzt.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ServerModule } from '@vw/sdk/server';
import type { Config } from './config';
import { Core } from './core/core';
import type { ClientFactory } from './core/ai';
import type { MailTransport } from './core/mail';
import { notificationRoutes } from './core/routes/notifications';
import { portalRoutes } from './core/routes/portal';
import { installHttpBasics } from './core/http';
import { authRoutes } from './core/routes/auth';
import { bootstrapAdmin, userRoutes } from './core/routes/users';
import { projectRoutes } from './core/routes/projects';
import { mountModules } from './core/runtime';

/**
 * Nur Proxys im eigenen Netz (Loopback, private Bereiche) dürfen die Client-IP über
 * X-Forwarded-For setzen. Steht der Server direkt im Internet, zählt die echte Verbindung.
 */
export function isPrivateAddress(addr: string): boolean {
  const a = addr.replace(/^::ffff:/, '');
  return (
    a === '::1' ||
    /^127\./.test(a) ||
    /^10\./.test(a) ||
    /^192\.168\./.test(a) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(a) ||
    /^f[cd][0-9a-f]{2}:/i.test(a)
  );
}

/** Optionen für buildApp, vor allem für Tests (Attrappen für Claude und E-Mail). */
export interface BuildOptions {
  aiFactory?: ClientFactory;
  dbFile?: string;
  mailTransport?: MailTransport;
}

/** Baut die Fastify-App mit Kern, allen Routen und den übergebenen Modulen. Gibt App, Kern und Ersteinrichtungs-Link zurück. */
export async function buildApp(
  config: Config,
  modules: ServerModule[],
  opts: BuildOptions = {}
): Promise<{ app: FastifyInstance; core: Core; bootstrapped: boolean }> {
  const core = new Core(config, modules, opts);
  const app = Fastify({
    logger: false,
    trustProxy: (addr: string, hop: number) => hop < config.trustProxyHops && isPrivateAddress(addr),
    bodyLimit: 2 * 1024 * 1024,
    // Hängende Anfragen nicht ewig offen halten (Uploads über langsame Leitungen brauchen etwas Luft)
    requestTimeout: 300_000
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 20 } });
  installHttpBasics(app, core);

  app.get('/api/health', async () => ({ ok: true, version: config.version }));
  authRoutes(app, core);
  userRoutes(app, core);
  projectRoutes(app, core);
  notificationRoutes(app, core);
  portalRoutes(app, core);
  mountModules(app, core);

  app.all('/api/*', async (_req, reply) => reply.status(404).send({ error: 'Unbekannte Adresse.', code: 'not_found' }));

  // Oberfläche (gebaute React-App) ausliefern; alle anderen Pfade gehen an index.html
  if (config.webDir && existsSync(path.join(config.webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.webDir, wildcard: false, index: false, maxAge: '1h' });
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== 'GET') return reply.status(404).send({ error: 'Nicht gefunden.' });
      reply.header('Cache-Control', 'no-cache');
      return reply.sendFile('index.html');
    });
  }

  const bootstrapped = !!bootstrapAdmin(core);
  app.addHook('onClose', async () => core.close());
  return { app, core, bootstrapped };
}
