# VOGELE Workspace

Eine Arbeitsumgebung für Kundenprojekte der Designagentur VOGELE – auf einer Domain, für alle Kunden.

- **VOGELE-Mitarbeiter** melden sich an, legen Projekte an (z. B. „GTG Landingpage“) und schalten je Projekt Module ein.
- **Kunden** brauchen kein Konto: Sie bekommen einen persönlichen Link (optional mit Passwort und Ablaufdatum) und sehen nur, was für sie freigegeben ist.
- **Claude** ist eingebaut (Texte, Entwürfe, Assistent) und lässt sich global und je Projekt ein- und ausschalten.
- Alles wird über die Oberfläche bedient. Nur der Admin richtet einmal den Server ein.

## Module

| Modul | Was es kann | Kunden |
|---|---|---|
| **Website** | Sitemap-Builder per Drag & Drop (Seiten, Blöcke, 6 Farben, „+“-Griffe, Hintergrund), Textansicht mit Editor je Block, Anhänge, Verlauf, Papierkorb, Export Word/PDF/Markdown, Struktur aus einem anderen Projekt übernehmen | Sitemap ansehen; mit Schreibrecht Texte und Anhänge hinterlegen |
| **Notizen** | Markdown-Notizen je Projekt, anheften, intern markieren, Claude schreibt/überarbeitet | ansehen oder eigene Notizen schreiben |
| **Fragebögen** | Baukasten mit 15 Fragetypen nach LimeSurvey-Vorbild (u. a. Matrix, Rangfolge, Skala, Weiterempfehlung/NPS, Auswahlliste, Zahl), Seiten und Bedingungen („nur zeigen, wenn …“), Darstellung im VOGELE-Briefbogen, Druck/PDF leer oder mit Antwort, öffentlicher Link (Passwort, Ablauf), Auswertung, CSV, Löschfristen, Claude-Entwurf | offene Fragebögen ansehen oder beantworten |
| **Freigaben** | Entwürfe (PDF/PNG/JPG/WebP) mit Versionen, Markierungen direkt im Bild, Freigabe oder Änderungswunsch, unveränderliches Protokoll | ansehen oder markieren und entscheiden |
| **V-SPACE** | Präsentationen im V-SPACE-Framework (eingefroren), Folien aus Bildern (PNG/JPG per Drag & Drop), Textfolien, Vorschau, Claude-Entwurf, Kundenlink, ZIP-Export für den Kundenraum | freigeschaltete Präsentationen ansehen |

Neue Module (z. B. Wiki, Aufgaben-Board, Zeiterfassung) kommen als eigener Ordner unter `modules/` dazu – siehe [docs/MODULE-ENTWICKELN.md](docs/MODULE-ENTWICKELN.md).

## Lokal testen (Windows, ohne Server)

Voraussetzung: **Node.js 22 LTS** (nodejs.org) und Git. In PowerShell:

```powershell
git clone https://github.com/mhvogele/vogele-workspace
cd vogele-workspace
npm install
npm run build
$env:ADMIN_EMAIL="mh@vogele.io"
npm start
```

Den Link `http://localhost:3000/einrichten/…` aus dem Fenster öffnen und ein Passwort setzen. Daten liegen im Ordner `data` (löschen = leer neu starten).

### Mit Beispielinhalten testen

Statt `npm start` einfach `npm run demo` starten (nach `npm run build`). Beim ersten Start legt der Workspace zwei Beispielprojekte an:

- **Beispiel Website-Relaunch** (erfundener Kunde): Sitemap mit Seiten, Blöcken, Farben, Hintergrund und Texten, Notizen (eine intern), ein offener Fragebogen mit Antwort, eine Freigabe mit Entwurf und Anmerkung, eine V-SPACE-Präsentation und ein Kundenlink.
- **Bäckerei Sonnenschein** (erfunden): die V-SPACE-Vorlage aus dem Framework-Repo und eine leere Sitemap.

Im Fenster stehen danach der Link zum Passwort-Setzen und der Kundenlink (am besten im privaten Fenster öffnen). Ohne `ADMIN_EMAIL` heißt der Admin `admin@demo.local`. Ganz neu beginnen: Ordner `data` löschen und `npm run demo` erneut starten.

Häufige Stolperstellen unter Windows:
- Fehler `crypto$2.getRandomValues is not a function`: Node ist zu alt, Node 22 LTS installieren und PowerShell neu öffnen.
- `npm.ps1 kann nicht geladen werden`: einmal `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` ausführen oder `npm.cmd` statt `npm` tippen.
- Die V-SPACE-Vorschau braucht Internet (three.js und Schriften kommen von CDNs).

## Schnellstart (Entwicklung)

```bash
npm install
npm run dev          # Server auf :3000, Oberfläche auf :5173 (leitet /api weiter)
```

Beim ersten Start ohne Datenbank wird mit `ADMIN_EMAIL=… npm run dev` ein Admin angelegt; der Einrichtungslink steht im Log.

```bash
npm run check        # Typen + alle Tests
npm run build        # Oberfläche und Server bauen
npm run test:e2e     # Browser-Durchstich (nach dem Build; braucht Playwright)
```

## Dokumentation

- [Architektur](docs/ARCHITEKTUR.md) – Aufbau, Kern, Modulvertrag, Sicherheit
- [Module entwickeln](docs/MODULE-ENTWICKELN.md) – Schritt für Schritt ein neues Modul
- [Versionierung und Updates](docs/VERSIONIERUNG-UND-UPDATES.md) – wie eine neue Version live geht
- [Betrieb auf Mittwald](docs/BETRIEB-MITTWALD.md) – einmalige Einrichtung, Sicherung
- [Datenschutz](docs/DATENSCHUTZ.md) – was gespeichert wird, Claude, To-dos
- [API](docs/API.md) – alle Endpunkte
- [CHANGELOG](CHANGELOG.md)

## Technik

Node 22 · TypeScript · Fastify · SQLite (eingebaut in Node) · React 19 · Vite · Vitest · Playwright · Docker
