# Code-Review VOGELE Workspace – 17.12.2026

Umfang: ganzes Repo auf Branch `claude/project-thread-dzyvq2` (Stand e2f17c8 plus Korrekturen aus diesem Review).
Checkliste: react-extended-code-review (manuell angewendet, der Skill ist noch nicht gespeichert).

## Ergebnis

**Änderungen nötig, Sicherheit erledigt.** Die zwei Sicherheitsfunde sind im selben Commit wie dieser Bericht behoben und getestet.
Weiterhin offen und laut Checkliste blockierend: Bei 147 exportierten Funktionen, Komponenten und Typen fehlt ein JSDoc-Kommentar.

| Bereich | Note | Anmerkung |
|---|---|---|
| Korrektheit | gut | 61 Unit-Tests und E2E-Durchstich grün |
| Sicherheit | gut (nach Fix) | XSS in Markdown und fehlende Bremse an öffentlichen Formularen behoben |
| Architektur / Modularität | sehr gut | Module nur über `ModuleContext`, Tabellenpräfix erzwungen, keine Querimporte |
| React-Qualität | gut | kleine Komponenten, Hooks `useLoad`/`useAction`; `confirm()`/`prompt()` noch im Einsatz |
| Typisierung | befriedigend | 53 `any`, meist an API-Antworten im Frontend |
| Tests | gut | alle Module haben eigene Tests, E2E deckt Gastrolle und öffentliche Links ab |
| Dokumentation | befriedigend | Architektur-, Modul-, Update- und Datenschutz-Doku vorhanden; JSDoc lückenhaft |
| Abhängigkeiten | gut | Produktion 0 Lücken; 3 nur in Test-Tools |

## Werkzeuge

- `tsc --noEmit`: fehlerfrei.
- `vitest`: 61/61 grün (vorher 59, plus zwei neue Sicherheitstests).
- E2E (`tests/e2e/smoke.mjs`): grün.
- `npm audit --omit=dev`: 0 Lücken. Vollständig: 3 in Testwerkzeugen (tinypool kritisch, @vitest/mocker mittel). Behebung = Umstieg auf vitest 4.
- ESLint: nicht eingerichtet.
- Dateigröße: größte Datei 316 Zeilen.

## Blocker

1. **XSS in `Markdown` (behoben).** `packages/ui/src/index.tsx`: Anführungszeichen wurden nicht maskiert. Ein Link wie `[x](https://a.de/"onmouseover="…)` konnte Attribute einschleusen. Jetzt werden `"` und `'` maskiert; Test `lässt keine Attribute über Anführungszeichen in Links einschleusen`.
2. **JSDoc fehlt (offen).** 147 Exporte ohne Kommentar, vor allem UI-Bausteine, SDK-Schnittstellen und Seitenkomponenten. Die Architektur-Doku erklärt das Zusammenspiel, aber die Checkliste verlangt Kommentare an jedem Export.

## Wichtig

3. **Keine Bremse an öffentlichen POSTs (behoben).** `config: { rateLimit: true }` in `apps/server/src/core/runtime.ts` tat nichts. Jetzt höchstens 30 Anfragen je IP und Route in 10 Minuten (`PUBLIC_POST_LIMIT`), danach 429. Test `bremst Passwort-Raten auf öffentlichen Links`.
4. **Testwerkzeuge veraltet.** vitest 3 bringt die drei Audit-Funde mit; `environmentMatchGlobs` ist abgekündigt. Umstieg auf vitest 4 mit `test.projects`.
5. **Docker-Image ungetestet.** In dieser Umgebung läuft kein Docker-Dienst. Die CI baut das Image beim ersten Release; vorher einmal lokal oder in GitHub Actions prüfen.

## Kleinere Punkte

6. **V-SPACE Kopf­felder (behoben).** Kundenname, Titel und Dauer gingen ungefiltert ins Framework. Jetzt ohne spitze Klammern (`plain()`).
7. **`/api/files` prüft nicht, ob das Modul im Projekt aktiv ist.** Dateikennungen sind nicht erratbar, trotzdem sollte die Route das Modul prüfen. Ebenso können Gäste Bilder nicht freigegebener Decks laden, wenn sie die Kennung kennen.
8. **`confirm()`/`prompt()`** in der Oberfläche durch eigene Dialoge (`Modal`) ersetzen.
9. **53 `any`**, vor allem bei API-Antworten. Gemeinsame Antworttypen im SDK würden das meiste abdecken.
10. **V-SPACE lädt three.js und Google Fonts von fremden Servern.** Im Framework-Kern, daher nicht geändert; Hinweis steht in `docs/DATENSCHUTZ.md`.

## Stärken

- Klare Modulgrenzen: Jedes Modul ist ohne die anderen lauffähig und testbar, neue Module brauchen keine Kernänderung.
- Sicherheitsgrundlagen sind durchgängig: CSRF-Header, scrypt, verschlüsselte Geheimnisse, Rechte-Stufen pro Modul, unveränderbares Freigabeprotokoll per Datenbank-Trigger.
- V-SPACE-Kern ist eingefroren und per Prüfsumme gesichert; Änderungen nur über `npm run vspace:update`.
- Update-Weg ist komplett beschrieben: Tag → Image → optional automatisches Mittwald-Update.

## Nächste Schritte

1. JSDoc an allen Exporten ergänzen.
2. vitest 4 und ESLint (mit react-hooks) einrichten.
3. `/api/files` an Modulstatus und Deck-Sichtbarkeit binden.
4. Docker-Image einmal bauen und auf Mittwald testen.
