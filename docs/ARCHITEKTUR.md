# Architektur

## Überblick

```
apps/
  server/        Fastify-Server: Kern + lädt alle Module, liefert die gebaute Oberfläche aus
  web/           React-Oberfläche (Shell): Anmeldung, Projekte, Verwaltung, Modul-Reiter
packages/
  sdk/           Vertrag zwischen Kern und Modulen (Server: server.ts, Oberfläche: web.ts, gemeinsam: shared.ts)
  ui/            Gemeinsame Oberflächen-Bausteine und Gestaltung (VOGELE-Look)
modules/
  notes/ questionnaires/ approvals/ vspace/
    src/server.ts   Server-Teil (Tabellen, Routen, Wartung)
    src/web.tsx     Oberflächen-Teil (Reiter im Projekt, öffentliche Seiten)
    test/           Tests des Moduls
    assets/         mitgelieferte Dateien (nur V-SPACE: das eingefrorene Framework)
tests/e2e/       Browser-Durchstich mit Playwright
```

Ein Prozess, eine SQLite-Datei, ein Datenordner. Das ist ein **modularer Monolith**: Module sind
streng getrennt (eigene Tabellen, eigene Routen, nur über das SDK mit dem Kern verbunden), laufen aber
im selben Prozess. Für die erwartete Last (eine Agentur, einige Dutzend Kunden) ist das robuster und
billiger als echte Microservices. Weil jedes Modul nur `ctx` und seine Routen kennt, lässt sich ein
Modul später als eigener Dienst betreiben, ohne die Oberfläche oder andere Module zu ändern.

## Der Kern (apps/server/src)

| Datei | Aufgabe |
|---|---|
| `config.ts` | Einstellungen aus Umgebungsvariablen |
| `db.ts` | SQLite öffnen, Migrationen (mit Sicherung davor), Tabellen-Schutz für Module (`assertOwnTables`) |
| `core/schema.ts` | Kern-Tabellen: users, sessions, projects, project_members, project_modules, guests, files, audit, settings |
| `core/core.ts` | Lädt Module, prüft Modul-Migrationen, baut den `ModuleContext` je Modul |
| `core/auth.ts` | Sitzungen, Zugriffsstufen |
| `core/security.ts` | Passwort-Hashes (scrypt), Tokens, Verschlüsselung (AES-256-GCM), Ratenbegrenzung |
| `core/files.ts` | Dateiablage im Datenordner, Metadaten in `files` |
| `core/ai.ts` | Claude-Anbindung (Anthropic SDK), Schalter, Protokoll der Nutzung |
| `core/http.ts` | Sicherheitsköpfe, CSRF-Prüfung, Fehlerbehandlung |
| `core/runtime.ts` | Hängt Modul-Routen an feste Adressen und prüft Rechte vor jedem Aufruf |
| `core/routes/*` | Kern-API: Anmeldung, Konten, Projekte, Kundenzugänge, Dateien, Assistent |

## Rollen und Rechte

- **Admin** (VOGELE): alles, inkl. Verwaltung (Konten, Claude) und Projekte löschen.
- **Mitarbeiter** (VOGELE): sieht und verwaltet nur Projekte, in denen er Mitglied ist. Legt Projekte und Kundenzugänge an.
- **Kundenzugang**: gehört zu genau einem Projekt. Hat je Modul eine Stufe. Nie `manage`.

Stufen: `none < view < comment < edit < manage`. Jedes Modul legt fest, welche Stufen Kunden bekommen können
(`guestLevels`). Jede Modul-Route verlangt eine Mindeststufe; der Kern prüft sie, bevor das Modul überhaupt aufgerufen wird.

## Ablauf einer Anfrage an ein Modul

```
GET /api/p/<projekt>/m/approvals/items
  → http.ts: Sitzung aus Cookie → principal
  → runtime.ts: Projekt vorhanden? Modul eingeschaltet? Stufe ≥ view? Archiviert?
  → zod prüft den Body
  → modules/approvals/src/server.ts Handler (bekommt projectId, principal, level)
  → Antwort (JSON, Datei oder Rohdaten)
```

Öffentliche Routen (`/api/public/m/<modul>/…`) brauchen keine Anmeldung; das Modul prüft selbst (Token, Passwort, Ablauf).

## Sicherheit

- Passwörter: scrypt mit Salz; mind. 10 Zeichen. Anmeldung: 8 Versuche je 15 Minuten.
- Sitzungen: zufälliges Token im Cookie `vw_session` (httpOnly, SameSite=Lax, Secure bei HTTPS), in der DB nur als SHA-256.
- Kundenlinks und Einrichtungslinks: Token nur gehasht gespeichert, erneuerbar, widerrufbar.
- CSRF: Jede schreibende API-Anfrage muss den Kopf `x-vw: 1` tragen (Formulare fremder Seiten können das nicht).
- Dateien: Auslieferung nur nach Rechteprüfung; HTML/SVG nie inline; `nosniff`. Freigabe-Uploads werden am Inhalt geprüft.
- Module können nur ihre eigenen Tabellen lesen und schreiben (Präfix-Prüfung bei jeder SQL-Anweisung).
- Geheimnisse (Claude-Schlüssel) verschlüsselt mit `APP_SECRET`.
- Sicherheitsköpfe: `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, HSTS bei HTTPS.

## Daten

Alles liegt in `DATA_DIR` (im Container `/data`):

```
/data/workspace.sqlite      Datenbank
/data/files/<projekt>/<id>  hochgeladene Dateien
/data/backups/              automatische Sicherung vor jedem Update mit neuen Migrationen
```

## Claude

Ein API-Schlüssel für den ganzen Workspace (Umgebung `ANTHROPIC_API_KEY` oder verschlüsselt in der Verwaltung).
Zwei Schalter: global (Admin) und je Projekt. Module rufen Claude nur über `ctx.ai.text()` oder `ctx.ai.json()`
auf; Antworten mit Schema werden mit Zod geprüft. Standardmodell `claude-opus-5-5` (in der Verwaltung änderbar),
mit serverseitigem Fallback bei Ablehnungen. Jede Nutzung steht ohne Inhalt im Projektprotokoll (Art, Tokens).
Kunden haben nie Zugriff auf Claude. Entwürfe werden nie automatisch gespeichert; VOGELE übernimmt sie bewusst.

## Oberfläche

React + React Router. Die Shell (`apps/web`) kennt nur das SDK; jedes Modul liefert eine `View`
(Reiter im Projekt) und optional öffentliche Seiten (`/o/<modul>/<pfad>`). Gestaltung in `packages/ui`:
dunkler Raum wie im V-SPACE, Schrift Commissioner (lokal ausgeliefert), eckige Formen, Farben aus der Palette „SB 2026“.
