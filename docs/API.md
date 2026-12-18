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
- `GET /api/notifications` – eigene Benachrichtigungen (`?limit=`, höchstens 100) und Zahl der ungelesenen
- `POST /api/notifications/read` – `{ ids: [...] }` oder `{ all: true }`
- `GET /api/me/notification-settings` – je Art: im Workspace / per E-Mail
- `PUT /api/me/notification-settings` – `{ prefs: [{ type, inApp, email }] }`
- `GET /api/admin/mail` – SMTP-Einstellungen (Passwort wird nie zurückgegeben)
- `PUT /api/admin/mail` – `{ host, port, secure, user, from, pass? }` (pass leer = unverändert, null = löschen)
- `POST /api/admin/mail/test` – Test-E-Mail an die eigene Adresse
- `POST /api/projects/:id/guests/:gid/portal` – Zugang ins Kundenportal aufnehmen (`{ email?, send? }`), liefert ggf. Einrichtungslink
- `DELETE /api/projects/:id/guests/:gid/portal` – aus dem Portal nehmen
- `GET /api/portal` – Kundenkonto und seine Projekte mit „neu/offen“ (Cookie `vw_client`)
- `POST /api/portal/enter/:guestId` – Projekt öffnen (normale Zugangs-Sitzung)
- `PATCH /api/portal/me` – Name, E-Mail-Benachrichtigung
- `POST /api/portal/password` – Passwort ändern
- `GET|POST /api/portal/setup/:token` – Passwort festlegen (Einladung, Passwort vergessen)
- `POST /api/portal/forgot` – Link zum neuen Passwort (antwortet immer gleich)
- `POST /api/portal/logout`
- Anmeldung im Portal über `POST /api/login` (Antwort `{ ok, portal: true }`); `GET /api/me` liefert zusätzlich `client`.
- `GET /api/health`

## Modul `website`

Geschützt unter `/api/p/:projectId/m/website`:

- `GET /site` – ab `view`: Seiten, Blöcke mit Text und Anhängen, Hintergrund, Stand (`rev`). Legt beim ersten Aufruf eine leere Startseite an.
- `GET /rev` – ab `view`: nur der Stand (zum Nachsehen, ob sich etwas geändert hat)
- `POST /ops` – `manage`: `{ ops: [...] }`, bis 50 Änderungen, alles oder nichts. Arten: `page.add`, `page.move`, `page.update`, `page.delete`, `page.restore`, `block.add`, `block.move`, `block.update`, `block.delete`, `block.restore`, `bg`. Antwort wie `/site` plus `created` (neue IDs).
- `GET /trash` – `manage`: Papierkorb
- `GET /blocks/:id` – ab `view`
- `PUT /blocks/:id/text` – ab `edit`: `{ html, baseUpdatedAt }`, 409 bei veraltetem Stand
- `GET /blocks/:id/history`, `GET /blocks/:id/history/:rid` – ab `view`
- `POST /blocks/:id/restore/:rid` – ab `edit`
- `POST /blocks/:id/files` – ab `edit`, Upload (PNG, JPG, WebP, GIF, PDF, DOC, DOCX, je bis 25 MB, Inhalt wird geprüft)
- `GET /files/:fid` – ab `view`; `DELETE /files/:fid` – ab `edit` (Kunden nur eigene)
- `POST /backgrounds` – `manage`, Hintergrundbild
- `GET /export?format=md|doc|html` – ab `view` (html = Druckansicht für PDF)
- `GET /blueprints` – `manage`: Projekte, aus denen die Struktur übernommen werden kann
- `POST /copy-structure` – `manage`: `{ fromProjectId }`, nur in ein leeres Projekt, nur Struktur
- `POST /blocks/:id/draft` – `manage`, Claude-Entwurf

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

Stationstypen im Feld `stations`: `welcome` (genau eine, zuerst), `cx` (Inhaltsfolie), `image` (Bildfolie: `src` = `img/<datei>` aus dem Bild-Upload, füllt die ganze Folie; `title`, `kicker`, `headline` optional) und `outro` (genau eine, zuletzt). Die Oberfläche lädt für „Folien aus Bildern“ zuerst die Bilder über `/decks/:id/images` hoch und speichert dann mit `PUT /decks/:id`.

Öffentlich unter `/api/public/m/vspace`:

- `GET /s/:token`
- `GET /s/:token/`
- `GET /s/:token/*`

Die Eingaben jeder Route sind im Code als Zod-Schema beschrieben (`body: z.object(…)`), dort stehen auch die Grenzen (Längen, erlaubte Werte).
