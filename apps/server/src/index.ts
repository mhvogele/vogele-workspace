/**
 * Startpunkt im Betrieb: Konfiguration lesen, App bauen, lauschen, täglich warten.
 */
import { loadConfig } from './config';
import { buildApp } from './app';
import { serverModules } from './modules';

const config = loadConfig();
const { app, core } = await buildApp(config, serverModules);

if (core.migrated.length) core.log('Datenbank aktualisiert', { migrations: core.migrated });
await app.listen({ port: config.port, host: config.host });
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
