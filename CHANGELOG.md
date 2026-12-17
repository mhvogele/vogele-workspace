# Änderungen

Format: [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).

## [Unveröffentlicht]

### Neu
- Modul **Website**: Sitemap-Builder (Drag & Drop, „+“-Griffe, Palette SB 2026, Hintergrund Raum/Hell/Farbe/Bild, „Nur Seiten“, Zoom, Ansicht teilen) und Textansicht mit Editor je Block (Kicker, Headline, Zwischenüberschrift, Liste), Anhänge bis 25 MB, Verlauf, Papierkorb (30 Tage), Export Word/PDF/Markdown, Struktur aus einem anderen Projekt übernehmen. Kunden sehen die Sitemap und schreiben mit Schreibrecht Texte.
- Verlauf mit Wiederherstellen für Notizen, Fragebögen, V-SPACE und Website-Texte.
- Anzeige, wer gerade dasselbe offen hat oder bearbeitet.
- Eigene Bestätigungs- und Eingabefenster statt der Browser-Dialoge.
- SDK: `ctx.history`, `ctx.access.level()`, `ctx.access.projects()`.
- Schutz gegen stilles Überschreiben: Notizen, Fragebögen und V-SPACE melden 409 mit Name und Zeit, wenn inzwischen jemand anderes gespeichert hat.
- Prüfsummen für Migrationen: eine nachträglich geänderte Migration stoppt den Start mit Meldung.
- Tests aus dem Testfall-Katalog, jetzt ohne ausstehende Fälle (141 Tests); Browser-Durchstich mit Sitemap und Kundentext.

### Sicherheit
- Markdown: Anführungszeichen in Links maskiert (XSS).
- Bremse für öffentliche Formulare und für Login-Versuche je IP; X-Forwarded-For nur von Proxys im eigenen Netz (`TRUST_PROXY_HOPS`).
- Passwortwechsel beendet alle anderen Sitzungen; unbekannte E-Mail und falsches Passwort dauern gleich lange.
- Content-Security-Policy für Oberfläche und API; im HTTPS-Betrieb ist ein eigenes `APP_SECRET` Pflicht.
- `/api/files` prüft Modulstatus und Sichtbarkeit; V-SPACE-Bilder werden am Inhalt geprüft.
- Fehlermeldungen von Fastify auf Deutsch und ohne Interna.

## [0.1.0] – 2026-12-17

### Neu
- Kern: VOGELE-Konten (Admin/Mitarbeiter, Einrichtungslinks), Projekte, Mitglieder, Kundenzugänge per Link mit Rechten je Modul, Dateien, Protokoll, Claude-Anbindung.
- Modul Notizen, Modul Fragebögen, Modul Freigaben, Modul V-SPACE (Framework v02).
- Docker-Image, CI und Release-Workflow für GitHub und Mittwald.
