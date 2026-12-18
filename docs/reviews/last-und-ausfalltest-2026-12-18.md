# Last- und Ausfalltest VOGELE Workspace – 18.12.2026

Ziel: die eigene, lokal gestartete Instanz (gebautes Bundle, Stand `d7dd135`, alle fünf Module, Heap-Grenze 512 MB wie ein kleiner Container).
Keine fremden oder produktiven Systeme. Ergänzt den [Angriffstest vom 17.12.](angriffstest-2026-12-17.md), dort waren Lasttests offen.

Werkzeuge:

- `tests/security/load-probe.mjs` startet den Server selbst, misst Arbeitsspeicher (RSS) und Antwortzeit von `/api/health` und räumt danach auf.
  Aufruf: `npm run build && node tests/security/load-probe.mjs [login-keys|guest-tokens|presence|upload|scrypt|export]`.
- `apps/server/test/resilience.test.ts` läuft mit `npm test`. Tests mit `it.fails` beschreiben das gewünschte Verhalten eines offenen Funds. Sobald der Fund behoben ist, werden sie rot und werden auf `it` umgestellt.

## Ergebnis

Ein Angreifer ohne Konto kann den Server heute mit wenigen hundert Anfragen zum Absturz bringen (Fund 1). Alle übrigen Funde brauchen einen Kundenlink oder belasten nur kurz.

| # | Fund | Wer kann es | Messung | Schwere |
|---|---|---|---|---|
| 1 | Login-Bremse speichert jeden Schlüssel (IP + E-Mail) für immer; E-Mail ohne Längengrenze | jeder, ohne Anmeldung | 341 Anfragen mit 1,5 MB langer E-Mail → Absturz (Speicher voll) | kritisch |
| 2 | Kundenlink-Bremse speichert jeden erfundenen Token für immer | jeder, ohne Anmeldung | 20.000 Tokens → +34 MB, bleibt belegt | mittel |
| 3 | Uploads werden ganz in den Arbeitsspeicher gelesen, bevor Typ und Modulgrenze (Website 25 MB) geprüft werden | Kunde mit Website „edit“ | 3 × 6 Dateien à 45 MB → Spitze +756 MB, danach 413 | mittel |
| 4 | Website-Export läuft beliebig oft gleichzeitig | Kunde mit Website „view“ | 10 Exporte à 19 MB → +367 MB, `/api/health` 957 ms | mittel |
| 5 | Anwesenheit räumt verlassene Einträge nur beim erneuten Öffnen auf | Kunde mit Zugang | 30.000 Kennungen → +77 MB, bleibt belegt | niedrig |
| 6 | Passwortprüfung (scrypt) läuft im Hauptthread | jeder | 40 Fehlversuche gleichzeitig → `/api/health` 191 ms | niedrig (Bremse greift nach 40) |
| 7 | Keine Speichergrenze für Node im Container, `requestTimeout` 0 | Betrieb | – | niedrig |

Die Funde sind an die Entwicklung im Kern weitergegeben. Vorgeschlagene Korrekturen:

1. E-Mail `z.string().max(254)`; `RateLimiter.blocked()` schreibt nichts, wenn es keine Fehlversuche gibt; abgelaufene Schlüssel werden regelmäßig gelöscht (oder Obergrenze je Bremse).
2. Gleiche Korrektur wirkt auch hier.
3. `fileSize` je Route an `req.parts({ limits })` übergeben, Typ vor dem Puffern prüfen, Gesamtgrenze je Anfrage.
4. Höchstens 1–2 Exporte gleichzeitig (Warteschlange) oder Bremse je Zugang.
5. Beim Lebenszeichen alle abgelaufenen Einträge entfernen, Obergrenze je Projekt.
6. Bleibt vorerst; bei mehr Last `crypto.scrypt` (asynchron) statt `scryptSync`.
7. `NODE_OPTIONS=--max-old-space-size=<ca. 75 % des Container-RAM>` im Mittwald-Container setzen, `requestTimeout` z. B. 120 s.

## Ausfallpunkte (SPOF)

| Teil | Was passiert bei Ausfall | Heute | Empfehlung |
|---|---|---|---|
| Ein Container, ein Prozess | alle Kunden und Mitarbeiter draußen, bis der Container neu startet | Healthcheck alle 30 s, `restart: unless-stopped` | reicht für die Größe; Fund 1 zuerst beheben, sonst ist der Neustart von außen auslösbar |
| SQLite-Datei auf einem Volume | alle Daten weg, wenn das Volume verloren geht | Sicherung nur vor Updates, im selben Volume | tägliche Sicherung außerhalb des Containers (Mittwald-Backup des Volumes oder `sqlite3 .backup` per Cronjob auf anderen Speicher), Wiederherstellung einmal üben |
| `APP_SECRET` | ohne ihn ist der gespeicherte Claude-Schlüssel nicht mehr lesbar | Pflicht im HTTPS-Betrieb | im Passwortmanager ablegen; Verlust kostet nur den Claude-Schlüssel (neu eintragen), keine Kundendaten |
| Ein einziger Admin | vergessenes Passwort → niemand kann Konten verwalten | Einrichtungslink nur, solange der Admin kein Passwort hat | zweites Admin-Konto (Notfall) anlegen oder dokumentierten Notfallweg (Einrichtungslink per Befehl im Container) |
| Claude (Anthropic) | Entwürfe und Assistent gehen nicht | Workspace läuft ohne Claude weiter, Fehler verständlich | nichts nötig |
| Image in GHCR / GitHub | kein neues Release möglich | laufender Container unberührt | nichts nötig |
| Wartung (Löschfristen) | ein Modul-Fehler stoppt die anderen nicht | geprüft im Test „Absturz in der Wartung …“ | – |
| Fehler in einem Modul | nur diese Anfrage gibt 500, Kern und andere Module laufen weiter | geprüft im Test | – |
| Bremsen und Anwesenheit im Arbeitsspeicher | nach einem Neustart zurückgesetzt | gewollt, eine Instanz | erst bei mehreren Instanzen in die Datenbank verlegen |

## Geprüft ohne Fund

- Einzelne Abfragen der Oberfläche (Seite, Stand, Verlauf) bleiben bei 100 Blöcken à 196 KB im Millisekundenbereich.
- Verlauf hält höchstens die festgelegte Zahl Fassungen je Datensatz (wächst nicht unbegrenzt).
- Körper über 2 MB → 413, mehr als 20 Dateien → 413 (aus dem Angriffstest, weiterhin gültig).
- SQLite im WAL-Modus mit `busy_timeout`; gleichzeitige Schreibzugriffe gehen nicht verloren (Tests G-10 bis G-12).

## Nicht geprüft

- Echter Mittwald-Container (RAM-Größe, Proxy-Zeitlimits, Volume-Backup). Nach dem ersten Deployment: RAM-Grenze im mStudio nachsehen und `NODE_OPTIONS` passend setzen.
- Langzeitbetrieb über Tage (schleichende Lecks außerhalb der gemessenen Stellen).

## Behoben (18.12.2026, gleicher Tag)

| Fund | Änderung | Nachweis |
|---|---|---|
| Login-Bremse wächst ohne Grenze (kritisch) | E-Mail höchstens 254 Zeichen, Passwort 500; `blocked()` legt nichts mehr an; abgelaufene Schlüssel werden regelmäßig gelöscht; lange Schlüssel nur als Prüfsumme; höchstens 20.000 Schlüssel je Bremse | `resilience.test.ts` (L-01, Obergrenze); Lastskript: 400 Logins +26 MB statt Absturz |
| Uploads ganz im Speicher | Dateityp wird vor dem Einlesen geprüft; Größen- und Anzahlgrenze je Route schon beim Empfang (`maxFileMb`, `maxFiles`); Gesamtgrenze je Anfrage; höchstens 300 MB Uploads gleichzeitig im Speicher, sonst 503 | `resilience.test.ts`; Lastskript: Spitze +102 MB statt +756 MB |
| Export parallel | Gleicher Stand wird einmal gebaut und als gemeinsamer Puffer ausgeliefert; höchstens 20 Exporte je Person und Minute | `resilience.test.ts`; Lastskript: Spitze +69 MB statt +367 MB |
| Anwesenheit räumt nicht auf | Aufräumen alle 30 s; höchstens 20 offene Datensätze je Person | `resilience.test.ts` (30.000 Kennungen → höchstens 20 Einträge). Das Lastskript misst weiter RSS-Zuwachs durch Müll der 30.000 Anfragen; mit 96 MB Heap läuft der Server stabil durch. |
| Keine Speichergrenze, kein Zeitlimit | Image setzt `NODE_OPTIONS=--max-old-space-size=768` (anpassbar); `requestTimeout` 300 s (Uploads über langsame Leitungen) | Dockerfile, `app.ts` |
