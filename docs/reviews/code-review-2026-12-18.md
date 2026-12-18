# Code-Review VOGELE Workspace – 18.12.2026

Umfang: `main` auf Stand `b25a676`, Schwerpunkt auf allem seit dem letzten Review (`1028653`, 17.12.): Kundenportal, Benachrichtigungen/SMTP, WYSIWYG-HTML, Fragebögen, Website-Modul, V-SPACE-Bildfolien. 114 Dateien, rund 9.500 neue Zeilen.
Checkliste: Skill `react-extended-code-review`.

## Ergebnis

**Änderungen nötig.** Kein Datenleck gefunden; die neuen Teile (HTML-Bereinigung, öffentliche Fragebögen, Bild-Uploads, Login) sind sorgfältig gebaut. Blockierend sind zwei Punkte im Kundenportal (Sitzungen nach Passwortwechsel, zu lange Reset-Links), eine Eingabe, mit der jede Person mit Schreibrecht den Server bis zu einer Minute blockieren kann, sowie, laut Checkliste, fehlende JSDoc-Kommentare und mehrere schwer lesbare JSX-Zeilen.

| Bereich | Note (1–5) | Blocker | Wichtig | Klein |
|---|---|---|---|---|
| Sicherheit | 3 | 3 | 1 | 2 |
| Komplexität | 3 | 0 | 1 | 0 |
| Wartbarkeit | 3 | 0 | 2 | 1 |
| Nachhaltigkeit | 3 | 0 | 2 | 1 |
| Performance / React-Korrektheit | 4 | 0 | 0 | 0 |
| Barrierefreiheit | 3 | 0 | 1 | 0 |
| Dokumentation (Pflicht) | 2 | 1 | 0 | 0 |
| Lesbarkeit (Pflicht) | 2 | 1 | 0 | 0 |

## Werkzeuge

- `tsc --noEmit`: fehlerfrei.
- `vitest`: 182/182 grün (16 Dateien).
- `npm audit --omit=dev`: 0 Lücken. Gesamt: 3 (2 kritisch, 1 mittel), weiterhin nur in Testwerkzeugen (vitest 3).
- ESLint: weiterhin nicht eingerichtet.
- Build: Haupt-Bundle 551 kB (168 kB gzip) in einem Stück; pdf.js wird korrekt nachgeladen.

## Blocker

### 1. [Sicherheit] Passwortwechsel im Portal beendet andere Sitzungen nicht — `apps/server/src/core/routes/portal.ts:73-83`
Wer das Passwort ändert, weil jemand anderes es kennt, wirft den Eindringling nicht hinaus: dessen Portal-Sitzung bleibt bis zu 30 Tage gültig. Bei VOGELE-Konten passiert das bereits richtig (`auth.ts:102`).
Lösung: nach dem Speichern alle anderen Kundensitzungen löschen (analog `core.auth.destroyAllFor(..., exceptToken)`), plus Test.
```ts
core.clients.destroyAllFor(c.id, req.cookies?.[CLIENT_COOKIE]); // Methode um exceptToken erweitern
```

### 2. [Sicherheit] „Passwort vergessen“-Link gilt 14 Tage — `apps/server/src/core/portal.ts:16, 45-50`
`issueSetupLink` wird für die Ersteinrichtung und für „Passwort vergessen“ genutzt, beide mit 14 Tagen. Ein Reset-Link liegt im Postfach und ist damit so gut wie ein Passwort; üblich sind 1–24 Stunden.
Lösung: Laufzeit als Parameter, z. B. `issueSetupLink(id, { hours: 2 })` für „vergessen“, 14 Tage nur für die Einladung. Mail-Text passt sich über `expiresAt` schon an.

### 3. [Sicherheit] `cleanHtml` legt den Server lahm — `packages/sdk/src/html.ts:21`
Der Tokenizer sucht bei jedem `<name` ohne schließendes `>` bis zum Textende. Gemessen: 60 kB aus `<a ` brauchen 1,1 s, 240 kB schon 16,8 s. Die Website-Route erlaubt 400 kB (`website/src/server.ts:249`), also rund 45 s, in denen Node keine andere Anfrage bedient. Auslösen kann das jede Person mit Schreibrecht auf Texte, auch Kundenzugänge mit „bearbeiten“; ebenso Notizen, Beschreibungen und V-SPACE-Texte.
Lösung: Tag-Muster begrenzen, damit ein fehlendes `>` nach kurzer Strecke aufgibt, z. B. `(?:[^>"']|"[^"]{0,2000}"|'[^']{0,2000}'){0,4000}>`, oder `<` ohne passendes `>` in den nächsten 8 kB direkt als Text behandeln. Test mit 400 kB `<a ` und Zeitgrenze (< 200 ms) dazu.

### 4. [Dokumentation] JSDoc fehlt an 204 von 329 Exporten (gestern 147)
Die Lücke ist mit den neuen Funktionen gewachsen. Am meisten: `packages/sdk/src/server.ts` (25), `packages/ui/src/index.tsx` (16), `modules/website/src/types.ts` (9), `apps/server/src/core/portal.ts` (8), `modules/questionnaires/src/schema.ts` (8), `modules/vspace/src/config.ts` (8).
Lösung: zuerst SDK und UI (die Schnittstellen für Modulentwickler), dann Kern, dann Module. Danach eine Regel (ESLint `jsdoc/require-jsdoc` für Exporte), damit es nicht wieder wächst.

### 5. [Lesbarkeit] Logik in überlangen JSX-Zeilen — 308 Zeilen über 180 Zeichen
Schwerpunkte: `modules/approvals/src/web.tsx` (39), `modules/vspace/src/web.tsx` (37), `modules/questionnaires/src/web.tsx` (32). Beispiel `approvals/src/web.tsx:93`: Datei-Auswahl, Notiz-Dialog, Upload und Neuladen in einem Inline-Handler auf einer Zeile; `:96` ebenso für Löschen mit Rückfrage.
Lösung: Handler als benannte Funktionen über dem JSX (`const uploadNewVersion = async (files) => { … }`), Prettier mit `printWidth: 140` einführen. Dabei kurze Namen ausschreiben, wo sie mehr als ein paar Zeilen leben (`f`, `it`, `sel`, `act` → `form`, `item`, `selectedId`, `action`).

## Wichtig

### 6. [Sicherheit] SMTP ohne erzwungenes TLS — `apps/server/src/core/mail.ts:33-37`
Bei Port 587 ist `secure: false`; nodemailer nutzt STARTTLS dann nur, wenn der Server es anbietet. Ein Angreifer im Netz kann das Angebot entfernen und das Postfach-Passwort im Klartext mitlesen.
Lösung: `requireTLS: !cfg.secure` in `createTransport`.

### 7. [Komplexität] Große Komponenten mit viel Zustand
`questionnaires/src/web.tsx` (601 Zeilen, `Builder` ~230 Zeilen, 22 `useState` in der Datei), `website/src/sitemap.tsx` (649), `website/src/server.ts` (668). Über den Richtwerten (400 Zeilen je Datei, 200 je Komponente).
Lösung: `Builder` in Seitenleiste, Fragenliste und Werkzeugleiste teilen; Zustand des Baukastens in einen `useReducer` oder Hook `useFormBuilder`. `website/src/server.ts` nach Bereichen (Seiten, Blöcke, Papierkorb, Export) in Dateien aufteilen.

### 8. [Wartbarkeit] `any` steigt: 69 (gestern 53)
Neu z. B. `questionnaires/src/web.tsx:571` (`useState<any>` für das öffentliche Formular), `portal.ts` mit `(req.params as any)`.
Lösung: Typ `FillableForm` gibt es schon; Routen-Parameter über Fastify-Generics typisieren.

### 9. [Nachhaltigkeit] Ein Bundle für alles
Alle Module und öffentlichen Seiten (Fragebogen-Link, Portal) laden die vollen 551 kB, auch Kunden, die nur einen Fragebogen ausfüllen.
Lösung: Modul-Oberflächen und öffentliche Seiten mit `React.lazy` laden. Öffentlicher Fragebogen dürfte dann unter 200 kB fallen.

### 10. [Barrierefreiheit] Klickbare `div`s ohne Tastaturbedienung
Listen- und Kartenelemente öffnen per `onClick` auf einem `div`, z. B. `approvals/src/web.tsx:35` (Freigabe-Karten) und `vspace/src/web.tsx:55` (Präsentationsliste). Mit Tastatur oder Screenreader nicht erreichbar.
Lösung: als `<button>` oder `<Link>` umsetzen (oder `role="button"`, `tabIndex={0}` und Enter/Leertaste). Die Markierungsfläche in Freigaben (`:200`) und die Sitemap-Leinwand sind Zeichenflächen und dürfen Mausbedienung bleiben.

### 11. [Nachhaltigkeit / Wartbarkeit] Testwerkzeuge und Linter weiter offen (aus dem Review vom 17.12.)
vitest 3 bringt die 3 Audit-Funde mit; ESLint mit `react-hooks` fehlt (6 `eslint-disable`-Kommentare im Code verweisen auf Regeln, die gar nicht laufen).

## Kleinere Punkte

12. **[Sicherheit] Dateien inline per Sperrliste** — `http.ts:73`: Nur `svg|html|xml|javascript` werden als Download erzwungen. Besser umgekehrt: inline nur für Bilder, PDF und `text/plain`, alles andere als Anhang; zusätzlich `Content-Security-Policy: sandbox` auf Dateiantworten.
13. **[Sicherheit, bitte prüfen] Deaktiviertes Kundenkonto** — `fromToken` sperrt das Portal sofort, aber Projekt-Sitzungen, die vorher über „Projekt öffnen“ entstanden sind, laufen weiter. Beim Deaktivieren auch die Zugangs-Sitzungen der zugehörigen `guests` beenden.
14. **[Wartbarkeit] Benachrichtigungen: N+1** — `notify.ts:101` liest die Einstellungen je Empfänger einzeln; bei wenigen Personen egal, bei Wachstum eine Abfrage für alle.
15. **[Nachhaltigkeit] Docker-Basis nur `node:22-alpine`** — auf Digest oder Minor-Version festnageln, damit ein Release-Build reproduzierbar ist; `.nvmrc` fehlt.

## Was gut gemacht ist

- **HTML-Bereinigung** (`packages/sdk/src/html.ts`): Allowlist ohne Attribute, Text wird vollständig maskiert, Server bereinigt jede gespeicherte Fassung und jeden Claude-Entwurf. Gezielte Umgehungsversuche (`<scr<script>ipt>`, Kommentare, CDATA, unvollständige Tags) liefen ins Leere; Schwachpunkt ist nur die Laufzeit (Blocker 3).
- **Login ohne Kontoverrat**: gleiche Antwortzeit für unbekannte Konten (Vergleichs-Hash), Bremse je IP+E-Mail und je IP, alte Sitzung wird beim Portal-Login verworfen.
- **Öffentliche Fragebögen**: Honigtopf, Bremse je IP und Route, CSV-Export entschärft Formeln (`=+-@`), Passwort serverseitig geprüft.
- **Bild-Uploads** prüfen die Dateisignatur (PNG/JPEG/WebP), nicht nur den MIME-Typ.
- **Tests** sind von 61 auf 182 gewachsen, inklusive Isolations-, Härtungs- und Ausfalltests.

## Nächste Schritte

1. Blocker 1 bis 3 (Portal-Sitzungen, Reset-Laufzeit, `cleanHtml`-Laufzeit) mit Tests beheben.
2. `requireTLS` für SMTP (Punkt 6), eine Zeile.
3. ESLint + Prettier + vitest 4 einrichten, dann JSDoc und lange JSX-Zeilen in einem Durchgang abarbeiten, beginnend bei SDK und UI.
4. `React.lazy` für Module und öffentliche Seiten.
5. Klickbare Karten und Listen als Buttons/Links.
6. `Builder` (Fragebögen) und `website/src/server.ts` aufteilen.

## Behoben (18.12.2026)

- **Blocker 1:** Passwortwechsel im Portal beendet alle anderen Portal-Sitzungen (`Clients.destroyAllFor(id, exceptToken)`), Test in `portal.test.ts`.
- **Blocker 2:** Link aus „Passwort vergessen“ gilt 2 Stunden, Einladungen weiter 14 Tage (`issueSetupLink(id, { hours })`), Test.
- **Blocker 3:** `cleanHtml` zerlegt HTML jetzt in einem linearen Durchgang (eigener Tokenizer statt Regex, Anführungszeichen nur in einem kurzen Fenster). 420 kB bösartige Eingaben unter 0,2 s; Test mit Zeitgrenze.
- **Blocker 4:** JSDoc an allen Exporten; ESLint-Regel `jsdoc/require-jsdoc` hält das fest (`npm run lint`, Teil von `npm run check`).
- **Blocker 5:** Prettier (printWidth 140) über den ganzen Code; Handler in Freigaben als benannte Funktionen, Kurznamen ausgeschrieben.
- **6:** SMTP mit `requireTLS`.
- **8:** `any` in Portal-Routen und öffentlichem Fragebogen typisiert; übrige `any` als Warnung im Linter sichtbar.
- **9:** Modul-Oberflächen werden bei Bedarf geladen; Haupt-Bundle 551 kB → 330 kB.
- **10:** Klickbare Karten und Listen über `clickable()` aus `@vw/ui` per Tastatur bedienbar (Tab, Enter, Leertaste).
- **11:** ESLint 10 mit `react-hooks` und `jsdoc`, vitest 5; `npm audit`: 0 Funde.
- **12:** Dateien nur noch für Bilder, PDF und reinen Text inline, sonst Download; zusätzlich `Content-Security-Policy: sandbox` (außer PDF).
- **13:** Entfällt derzeit: Kundenkonten lassen sich noch nicht deaktivieren. Beim Bau dieser Funktion auch die Zugangs-Sitzungen beenden.
- **14:** Benachrichtigungen lesen die Einstellungen aller Empfänger in einer Abfrage.
- **15:** Docker-Basis `node:22.23-alpine`, `.nvmrc`.
- **Offen:** 7 (große Komponenten `Builder` und `website/src/server.ts` aufteilen).
