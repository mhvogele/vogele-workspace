# API

Alle Antworten sind JSON (außer Dateien/HTML/ZIP/CSV). Fehler: `{ "error": "Meldung", "code": "…" }` mit passendem HTTP-Status.
Jede schreibende Anfrage braucht den Kopf `x-vw: 1`. Anmeldung über das Cookie `vw_session`.

Stufen: `view < comment < edit < manage` (manage = VOGELE-Konto mit Projektzugriff).

## Kern

- `GET /api/me`
- `POST /api/login`
- `POST /api/logout`
- `GET /api/setup/:token`
- `POST /api/setup/:token`
- `POST /api/me/password`
- `PATCH /api/me`
- `GET /api/guest/:token`
- `POST /api/guest/:token`
- `GET /api/modules`
- `GET /api/projects`
- `GET /api/projects/:id`
- `POST /api/projects`
- `PATCH /api/projects/:id`
- `DELETE /api/projects/:id`
- `GET /api/projects/:id/members`
- `PUT /api/projects/:id/members`
- `GET /api/projects/:id/guests`
- `POST /api/projects/:id/guests`
- `PATCH /api/projects/:id/guests/:gid`
- `POST /api/projects/:id/guests/:gid/link`
- `DELETE /api/projects/:id/guests/:gid`
- `GET /api/projects/:id/audit`
- `GET /api/projects/:id/storage`
- `GET /api/files/:fid`
- `POST /api/projects/:id/assistant`
- `GET /api/admin/users`
- `GET /api/users`
- `POST /api/admin/users`
- `PATCH /api/admin/users/:id`
- `POST /api/admin/users/:id/setup-link`
- `GET /api/admin/settings`
- `PUT /api/admin/settings`
- `GET /api/admin/audit`
- `GET /api/health`

## Modul `notes`

Geschützt unter `/api/p/:projectId/m/notes`:

- `GET /notes` – ab Stufe `view`
- `GET /notes/:id` – ab Stufe `view`
- `POST /notes` – ab Stufe `edit`
- `PUT /notes/:id` – ab Stufe `edit`
- `DELETE /notes/:id` – ab Stufe `edit`
- `POST /draft` – ab Stufe `manage`

## Modul `questionnaires`

Geschützt unter `/api/p/:projectId/m/questionnaires`:

- `GET /types` – ab Stufe `view`
- `GET /forms` – ab Stufe `view`
- `GET /forms/:id` – ab Stufe `view`
- `POST /forms` – ab Stufe `manage`
- `PUT /forms/:id` – ab Stufe `manage`
- `DELETE /forms/:id` – ab Stufe `manage`
- `POST /forms/:id/share` – ab Stufe `manage`
- `POST /forms/:id/answer` – ab Stufe `comment`
- `GET /forms/:id/responses` – ab Stufe `manage`
- `GET /forms/:id/summary` – ab Stufe `manage`
- `GET /forms/:id/export.csv` – ab Stufe `manage`
- `DELETE /responses/:rid` – ab Stufe `manage`
- `POST /draft` – ab Stufe `manage`

Öffentlich unter `/api/public/m/questionnaires`:

- `GET /f/:token`
- `POST /f/:token/open`
- `POST /f/:token`

## Modul `approvals`

Geschützt unter `/api/p/:projectId/m/approvals`:

- `GET /items` – ab Stufe `view`
- `POST /items` – ab Stufe `manage`
- `GET /items/:id` – ab Stufe `view`
- `PATCH /items/:id` – ab Stufe `manage`
- `DELETE /items/:id` – ab Stufe `manage`
- `POST (Datei-Upload) /items/:id/versions` – ab Stufe `manage`
- `GET /versions/:vid/file` – ab Stufe `view`
- `POST /versions/:vid/marks` – ab Stufe `comment`
- `PATCH /marks/:mid` – ab Stufe `comment`
- `DELETE /marks/:mid` – ab Stufe `comment`
- `POST /items/:id/decide` – ab Stufe `comment`
- `GET /items/:id/protocol.txt` – ab Stufe `manage`

## Modul `vspace`

Geschützt unter `/api/p/:projectId/m/vspace`:

- `GET /info` – ab Stufe `view`
- `GET /decks` – ab Stufe `view`
- `GET /decks/:id` – ab Stufe `view`
- `POST /decks` – ab Stufe `manage`
- `PUT /decks/:id` – ab Stufe `manage`
- `POST /decks/:id/duplicate` – ab Stufe `manage`
- `DELETE /decks/:id` – ab Stufe `manage`
- `POST (Datei-Upload) /decks/:id/images` – ab Stufe `manage`
- `DELETE /decks/:id/images/:iid` – ab Stufe `manage`
- `POST /decks/:id/share` – ab Stufe `manage`
- `GET /decks/:id/view` – ab Stufe `view`
- `GET /decks/:id/view/` – ab Stufe `view`
- `GET /decks/:id/view/*` – ab Stufe `view`
- `GET /decks/:id/export.zip` – ab Stufe `manage`
- `POST /decks/:id/draft` – ab Stufe `manage`

Öffentlich unter `/api/public/m/vspace`:

- `GET /s/:token`
- `GET /s/:token/`
- `GET /s/:token/*`

Die Eingaben jeder Route sind im Code als Zod-Schema beschrieben (`body: z.object(…)`), dort stehen auch die Grenzen (Längen, erlaubte Werte).
