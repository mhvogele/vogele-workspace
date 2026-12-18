# Datenschutz

Stand: 17.12.2026. Das ist eine technische Bestandsaufnahme, keine Rechtsberatung. Vor dem Einsatz mit echten Kundendaten bitte mit dem Datenschutzbeauftragten bzw. einer Fachperson abstimmen.

## Rollen

- **VOGELE** ist Verantwortlicher für die eigenen Konten und – je nach Vertrag – Auftragsverarbeiter für Inhalte, die Kunden einstellen (Antworten, Kommentare, Freigaben).
- **Mittwald** (Hosting, Rechenzentren in Deutschland) ist Auftragsverarbeiter → AVV im mStudio abschließen.
- **Anthropic** (Claude) ist Auftragsverarbeiter, nur wenn Claude eingeschaltet ist → Data Processing Addendum (DPA) der Anthropic-Handelsbedingungen; Datenübermittlung in die USA (Standardvertragsklauseln / Data Privacy Framework prüfen).

## Was der Workspace speichert

| Daten | Wo | Wie lange |
|---|---|---|
| VOGELE-Konten: Name, E-Mail, Passwort-Hash, letzte Anmeldung | Datenbank | bis zur Deaktivierung/Löschung |
| Sitzungen: Token-Hash, IP, Browser | Datenbank | 30 Tage, abgelaufene werden täglich gelöscht |
| Kundenzugänge: Bezeichnung, optional Name/E-Mail, Rechte, letzte Nutzung | Datenbank | bis zum Löschen des Zugangs/Projekts |
| Kundenportal-Konten: E-Mail, Name, Passwort-Hash, Einstellung „E-Mail bei Neuem“, letzte Anmeldung, letzter Besuch je Projekt | Datenbank | bis zum Löschen; ohne Zugang zu einem Projekt sieht das Konto nichts mehr |
| Benachrichtigungen (Titel, kurzer Text, Link) je VOGELE-Konto, Einstellungen je Art | Datenbank | 90 Tage, dann automatisch gelöscht |
| Protokoll: wer hat wann was getan (ohne Inhalte), bei Anmeldungen die IP | Datenbank | bis zum Löschen des Projekts (Workspace-Protokoll unbegrenzt – Frist festlegen, s. u.) |
| Fragebogen-Antworten, Name (falls abgefragt), Zeitpunkt der Einwilligung | Datenbank | Löschfrist je Fragebogen (Standard 365 Tage, automatisch) |
| Freigaben: Name, Zeit, Version, Datei-Prüfsumme, **IP und Browser** | Datenbank, unveränderlich | bis zum Löschen des Projekts (Nachweis) |
| Hochgeladene Dateien | Datenordner | bis zum Löschen in Modul oder Projekt |

Nicht gespeichert: keine Tracking- oder Analyse-Cookies, keine IP bei öffentlichen Fragebögen, kein Verlauf von Claude-Gesprächen (der Assistent behält nichts; im Protokoll steht nur „Claude genutzt“ mit Tokenzahl).

Cookies: nur technisch notwendige Sitzungs-Cookies, `vw_session` und für das Kundenportal `vw_client` (beide httpOnly, Secure, SameSite=Lax). Kein Cookie-Banner nötig.

E-Mails (Benachrichtigungen, Einladungen) gehen über das in der Verwaltung eingetragene Postfach. Kunden bekommen E-Mails nur, wenn sie im Portal sind, und können sie dort abschalten. Mit dem Mail-Anbieter (z. B. Mittwald) ist ein AV-Vertrag nötig, der meist schon mit dem Hosting besteht.
Schrift (Commissioner) wird vom eigenen Server geladen.

## Claude (Anthropic)

- Ausgeschaltet, bis der Admin es global **und** im jeweiligen Projekt einschaltet.
- Nur VOGELE-Konten können Claude nutzen; Kunden nie.
- An Claude gehen: die Anweisung, der zu überarbeitende Text, beim Assistenten Projektname, Kunde, Projektbeschreibung und ein kurzer Auszug der Inhalte (Titel von Notizen, Fragebögen, Freigaben, Präsentationen; Notiztexte und Website-Texte gekürzt). Keine Dateien, keine Fragebogen-Antworten, keine Kundenzugangsdaten.
- Anthropic löscht API-Ein- und -Ausgaben nach eigener Angabe standardmäßig innerhalb von 30 Tagen; Ausnahmen u. a. bei Verstößen gegen die Nutzungsrichtlinien. Daten aus der kommerziellen API werden laut Anthropic nicht zum Training verwendet (aktuellen Stand im Anthropic Privacy Center prüfen).
- Empfehlung: Im Team festhalten, dass keine besonders sensiblen personenbezogenen Daten in Claude-Anweisungen gehören.

## Freigabe-Protokoll

Name, Zeitpunkt, Version, SHA-256 der Datei, IP-Adresse und Browser werden gespeichert, damit eine Freigabe später nachweisbar ist (berechtigtes Interesse, Art. 6 Abs. 1 lit. f DSGVO). Der Kunde sieht vor dem Klick den Hinweis „Name, Zeitpunkt, Version und IP-Adresse werden protokolliert“. Das Protokoll ist technisch unveränderlich (Datenbank-Trigger); ein Element mit Entscheidungen lässt sich nur archivieren.

## Fragebögen

- Einwilligungstext je Fragebogen (Vorlage ist eingetragen, bitte juristisch prüfen); ohne Häkchen kein Absenden.
- Löschfrist je Fragebogen; tägliche Wartung löscht ältere Antworten automatisch.
- Öffentliche Links: zufälliges Token, optional Passwort und Ablaufdatum; Bot-Schutz ohne Captcha-Dienst (Honigtopf-Feld).
- Export als CSV nur für VOGELE.

## V-SPACE – offener Punkt

Das eingefrorene V-SPACE-Framework lädt beim Anzeigen **three.js von cdnjs.cloudflare.com und cdn.jsdelivr.net sowie Schriften von Google Fonts**. Dabei wird die IP-Adresse der Betrachter an diese Anbieter übertragen (bei Google Fonts haben deutsche Gerichte das bereits beanstandet).
Empfehlung: im Repository `v-space-framework` three.js, CSS3DRenderer und die Schriften lokal einbinden, neue Framework-Version erstellen und mit `npm run vspace:update` übernehmen. Der Workspace ändert das Framework bewusst nicht selbst.

## To-dos vor dem Livegang

1. AVV mit Mittwald abschließen.
2. Wenn Claude genutzt wird: Anthropic-DPA akzeptieren, US-Übermittlung im Verarbeitungsverzeichnis dokumentieren.
3. Datenschutzhinweis für Kunden (Link im Fuß der Kunden-Seiten) und Eintrag im Verzeichnis der Verarbeitungstätigkeiten.
4. Löschkonzept: Projekte nach Projektende archivieren und nach Frist löschen (Projekt löschen entfernt alle Inhalte, Dateien, Zugänge und Protokolle des Projekts).
5. V-SPACE-Framework auf lokale Bibliotheken und Schriften umstellen (s. o.).
6. Einwilligungsvorlage für Fragebögen juristisch prüfen.
