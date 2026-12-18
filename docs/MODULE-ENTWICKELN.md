# Ein neues Modul entwickeln

Beispiel: ein Aufgaben-Board (`tasks`). Ein Modul ist ein Ordner mit Server-Teil, Oberfläche und Tests.

## 1. Ordner anlegen

```
modules/tasks/
  package.json
  src/server.ts
  src/web.tsx
  test/tasks.test.ts
```

`package.json`:

```json
{
  "name": "@vw/module-tasks",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "exports": { "./server": "./src/server.ts", "./web": "./src/web.tsx" }
}
```

Danach einmal `npm install` (verlinkt das Paket).

## 2. Server-Teil

```ts
import { z } from 'zod';
import { defineServerModule, notFound } from '@vw/sdk/server';
import { newId } from '@vw/sdk/shared';

export default defineServerModule({
  id: 'tasks',                       // nur a–z und 0–9
  name: 'Aufgaben',
  version: '1.0.0',
  description: 'Aufgaben-Board je Projekt.',
  icon: 'board',
  guestLevels: ['view', 'comment'],  // was Kunden bekommen können ([] = nur VOGELE)
  migrations: [{
    id: '001-start',                 // nie ändern, später '002-…' anhängen
    sql: `CREATE TABLE m_tasks_cards (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, column TEXT NOT NULL)`
  }],
  routes(r, ctx) {
    r.get('/cards', { level: 'view' }, (req) =>
      ctx.db.all('SELECT * FROM m_tasks_cards WHERE project_id = ?', req.projectId));
    r.post('/cards', { level: 'manage', body: z.object({ title: z.string().min(1) }) }, (req) => {
      const id = newId();
      ctx.db.run('INSERT INTO m_tasks_cards VALUES (?, ?, ?, ?)', id, req.projectId, req.body.title, 'todo');
      ctx.audit.log(req, 'task.created', { id });
      return { id };
    });
  },
  onProjectDelete(projectId, ctx) {
    ctx.db.run('DELETE FROM m_tasks_cards WHERE project_id = ?', projectId);
  }
});
```

Regeln:

- **Immer nach `project_id` filtern.** Der Kern prüft das Projekt-Recht, das Modul muss nur Daten dieses Projekts liefern.
- Tabellen nur mit Präfix `m_<id>_`. Zugriff auf andere Tabellen wirft einen Fehler.
- Fehler mit `notFound()`, `badRequest()`, `forbidden()`, `conflict()` – Text auf Deutsch, er wird angezeigt.
- Dateien über `ctx.files`, Claude über `ctx.ai`, Protokoll über `ctx.audit`, Ereignisse über `ctx.events`.
- Öffentliche Seiten (ohne Anmeldung) über `publicRoutes`; dort selbst Token/Passwort/Ablauf prüfen.
- `maintenance(ctx)` läuft täglich (z. B. Löschfristen).
- Gleichzeitiges Bearbeiten: `baseUpdatedAt` annehmen und mit `assertFresh()` prüfen, neuen Stand mit `nextStamp()` setzen.
- Verlauf: `ctx.history.record({ projectId, kind, entityId, data, byName })` bei jedem Speichern; Routen `…/history`, `…/history/:rid`, `…/restore/:rid` nach dem Muster der Notizen.
- Benachrichtigungen: Arten im Modul unter `notifications: [{ type: 'decided', label: '…', email: true }]` angeben und dann `ctx.notify.send({ projectId, type, title, body, path, actor: req.principal, groupKey })` aufrufen. Der Kern verteilt an Admins und Projektmitglieder nach deren Einstellungen, lässt den Auslöser aus und fasst gleiche `groupKey` innerhalb einer Stunde zusammen.
- Kundenportal: `portalSummary({ projectId, principal, since }, ctx)` liefert Zeilen wie `{ label: 'Entwürfe warten auf Ihre Freigabe', count: 2, path: '/abc' }`. Nur zählen, was dieser Zugang sehen darf. Mit `clients: true` in `ctx.notify.send` bekommen auch Portal-Kunden (mit Zugriff auf das Modul) eine E-Mail.
- Andere Projekte: `ctx.access.level(principal, projectId)` und `ctx.access.projects(principal)` (z. B. Vorlage aus einem anderen Projekt übernehmen). Liefert nur Projekte, in denen das Modul an ist und die Person Zugriff hat.

Verfügbare Bausteine stehen in `packages/sdk/src/server.ts` (vollständig kommentiert).

## 3. Oberfläche

```tsx
import { defineWebModule, type ModuleViewProps } from '@vw/sdk/web';
import { Button, Spinner, useLoad } from '@vw/ui';

function TasksView({ api, level }: ModuleViewProps) {
  const cards = useLoad(() => api.get<{ id: string; title: string }[]>('/cards'));
  if (!cards.data) return <Spinner />;
  return <div className="stack">{cards.data.map((c) => <div key={c.id} className="card">{c.title}</div>)}
    {level === 'manage' && <Button onClick={() => api.post('/cards', { title: 'Neu' }).then(cards.reload)}>Neue Karte</Button>}</div>;
}

export default defineWebModule({ id: 'tasks', name: 'Aufgaben', icon: 'board', View: TasksView });
```

`api` zeigt schon auf `/api/p/<projekt>/m/tasks`. Bausteine und Gestaltung aus `@vw/ui` verwenden.

## 4. Registrieren

Je eine Zeile in `apps/server/src/modules.ts` und `apps/web/src/modules.ts`. In der Oberfläche steht dort `{ id, name, load: () => import('@vw/module-<id>/web') }`: Die Oberfläche wird erst geladen, wenn sie gebraucht wird; Kennung und Name müssen zum Modul passen (ein Test prüft das).

## 5. Tests

```ts
import tasks from '../src/server';
import { project, testApp } from '../../../apps/server/test/helpers';

it('legt Karten an', async () => {
  const t = await testApp([tasks]);
  t.user('a@vogele.io', 'admin');
  const a = await t.login('a@vogele.io');
  const p = await project(a, ['tasks']);
  expect((await a.post(`/api/p/${p.id}/m/tasks/cards`, { title: 'X' })).status).toBe(200);
  await t.cleanup();
});
```

Mit `t.guest(owner, projectId, { tasks: 'view' })` einen Kundenzugang testen, mit `fakeClaude()` aus `fixtures.ts` Claude ersetzen.

## 6. Freigeben

`npm run check`, Eintrag im CHANGELOG unter „Unveröffentlicht“, Pull Request. Nach dem Merge mit `npm run release -- minor` veröffentlichen.
Bestehende Projekte sehen das neue Modul in den Projekt-Einstellungen und schalten es dort ein.
