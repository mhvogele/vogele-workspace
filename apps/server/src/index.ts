/**
 * Startpunkt im Betrieb: Konfiguration lesen, App bauen, lauschen, täglich warten.
 */
import { loadConfig } from './config';
import { buildApp } from './app';
import { serverModules } from './modules';
import { remindSetup, seedDemo } from './demo';

// `npm run demo`: Beispielprojekte anlegen. Ohne ADMIN_EMAIL heißt der Admin admin@demo.local (nur zum Ausprobieren).
const demo = process.argv.includes('--demo');
if (demo && !process.env.ADMIN_EMAIL) process.env.ADMIN_EMAIL = 'admin@demo.local';

const config = loadConfig();
const { app, core, bootstrapped } = await buildApp(config, serverModules);

if (core.migrated.length) core.log('Datenbank aktualisiert', { migrations: core.migrated });
if (demo) await seedDemo(app, core);
else remindSetup(core, bootstrapped);
// Ohne HOST auf IPv4 und IPv6 lauschen: Unter Windows löst „localhost“ zuerst nach ::1 auf,
// ein reiner IPv4-Server macht dann jede Anfrage spürbar langsamer. Fällt ohne IPv6 auf IPv4 zurück.
if (config.host) await app.listen({ port: config.port, host: config.host });
else await app.listen({ port: config.port, host: '::' }).catch(() => app.listen({ port: config.port, host: '0.0.0.0' }));
core.log(`VOGELE Workspace ${config.version} läuft`, { url: config.publicUrl, port: config.port });

// Tägliche Wartung (Sitzungen, Löschfristen der Module). Erster Lauf eine Minute nach dem Start.
const daily = () => core.maintenance().catch((e) => core.log('Wartung fehlgeschlagen', { error: String(e) }));
setTimeout(daily, 60_000).unref();
setInterval(daily, 24 * 3600_000).unref();

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    core.log('Wird beendet …');
    await app.close();
    process.exit(0);
  });
}
