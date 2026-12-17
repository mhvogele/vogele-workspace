# Angriffstest VOGELE Workspace – 17.12.2026

Ziel: die eigene, lokal gestartete Instanz (gebautes Docker-Bundle `apps/server/dist/server.js`, leere Datenbank, alle vier Module).
Keine fremden oder produktiven Systeme. Auftrag vom Eigentümer des Repos.

Vorgehen: automatisierte Tests (`apps/server/test/isolation.test.ts`, `hardening.test.ts`, Modultests) plus ein Skript mit echten HTTP-Anfragen gegen den laufenden Server (Ablauf unten). Rollen: Admin, Mitarbeiter mit eigenem Projekt P1, Kunde mit Link für P1, fremdes Projekt P2 mit vertraulicher Notiz.

## Ergebnis

Nach den Korrekturen ist kein offener Fund mit Schweregrad hoch oder mittel übrig. Alle unten als „behoben“ markierten Punkte haben einen automatischen Test.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| 1 | Notiz-Links: Anführungszeichen nicht maskiert, Attribute einschleusbar (XSS) | hoch | behoben |
| 2 | Client-IP aus `X-Forwarded-For` ungeprüft übernommen: Login- und Formularbremse per gefälschtem Header umgehbar | hoch | behoben |
| 3 | Öffentliche Formulare und Passwortabfragen ohne Bremse (Passwort-Raten) | mittel | behoben |
| 4 | Login-Bremse nur je IP+E-Mail: viele Konten von einer IP durchprobierbar | mittel | behoben |
| 5 | Unbekannte E-Mail antwortet messbar schneller als falsches Passwort (Konten erkennbar) | mittel | behoben |
| 6 | Passwortwechsel lässt andere Sitzungen offen | mittel | behoben |
| 7 | Mit vergessenem `APP_SECRET` startet der Betrieb mit öffentlich bekanntem Schlüssel; gespeicherter Claude-Schlüssel wäre entschlüsselbar | mittel | behoben (Start verweigert) |
| 8 | Keine Content-Security-Policy für Oberfläche und API | mittel | behoben |
| 9 | V-SPACE nimmt HTML mit Bild-Dateityp an (ausgeliefert mit `nosniff`, daher nicht ausführbar, aber unnötig) | niedrig | behoben |
| 10 | `/api/files` prüft nicht, ob das Modul im Projekt aktiv ist; Kunden können Bilder nicht freigeschalteter Präsentationen laden, wenn sie die Kennung kennen | niedrig | behoben |
| 11 | Fastify-Fehlertexte englisch und mit internen Codes | niedrig | behoben |
| 12 | Stilles Überschreiben bei gleichzeitigem Bearbeiten | Datenverlust | behoben |
| 13 | Geänderte Migrationen wurden nicht erkannt | Betrieb | behoben |

### Wiederholen

- 1: Notiz mit `[x](https://a.de/"onmouseover="alert(1))` → vorher `onmouseover` am Link. Test `packages/ui/test/markdown.web.test.tsx`.
- 2: 12 Login-Versuche mit wechselndem `X-Forwarded-For: 10.9.9.<n>` → vorher nie 429. Jetzt zählt der Header nur, wenn die Verbindung aus einem privaten Netz kommt (Proxy), und nur der letzte Eintrag (`TRUST_PROXY_HOPS`). Test „gefälschtes X-Forwarded-For“.
- 3/4: 40 falsche Passwörter auf `/api/public/m/questionnaires/f/<token>/open` bzw. 45 verschiedene E-Mails auf `/api/login` → jetzt 429.
- 5: Zeitmessung unbekannte vs. bekannte E-Mail → vorher ~2 ms gegen ~18 ms.
- 7: `PUBLIC_URL=https://…` ohne `APP_SECRET` → Start bricht jetzt ab.

## Geprüft ohne Fund

- Fremde Projekte: jede Modulroute mit Kennungen aus P2 über die Adresse von P1 (lesen, ändern, löschen, Dateien, V-SPACE-Auslieferung) → 404, Daten unverändert.
- Pfad-Tricks: `../`, `%2f`, Groß-/Kleinschreibung der Projekt-ID, Traversal in statischen Dateien und in der V-SPACE-Auslieferung.
- CSRF: schreibende Anfragen ohne `x-vw` (auch als `text/plain`) → 403. Keine CORS-Freigabe für fremde Seiten.
- Prototype Pollution über JSON (`__proto__`, `constructor`) → abgewiesen.
- `X-HTTP-Method-Override` wird ignoriert.
- SQL-Einschleusung in Parametern und Login → wirkungslos (nur vorbereitete Abfragen).
- Kunde ändert eigene Rechte, Mitarbeiter trägt sich in fremdes Projekt ein, Kunde erreicht Verwaltung oder Admin → 403/404.
- Upload-Grenzen: Body über 2 MB → 413, mehr als 20 Dateien → 413, Dateinamen mit Pfaden, Steuerzeichen und Header-Einschleusung → entschärft.
- HTML/SVG-Dateien werden nur als Download ausgeliefert, immer mit `nosniff`.
- Fragebogen: unbekannte Felder werden verworfen, Freitext auf 1.000 bzw. 20.000 Zeichen gekürzt, keine IP in Antworten.
- Open Redirect über V-SPACE-Weiterleitungen: Ziel bleibt immer auf der eigenen Domain.
- Cookies: `HttpOnly`, `SameSite=Lax`, bei HTTPS `Secure`. Abmelden macht kopierte Cookies wertlos.
- Claude-Schlüssel erscheint nie im Klartext in Antworten oder Protokoll.

## Hinweise ohne Code-Änderung

- **V-SPACE lädt three.js und Schriften von fremden Servern** (Kern-Framework, eingefroren). Die Richtlinie für Präsentationen erlaubt genau diese Hosts. Datenschutzhinweis siehe `docs/DATENSCHUTZ.md`.
- **Lokaler Test hinter keinem Proxy:** Kommt eine Anfrage von `127.0.0.1`, gilt sie als Proxy und `X-Forwarded-For` zählt. Das ist im Betrieb hinter Mittwald richtig; ohne Proxy `TRUST_PROXY_HOPS=0` setzen.
- **Speicher bei Uploads:** Uploads werden im Arbeitsspeicher gesammelt (bis 20 × `MAX_UPLOAD_MB`). Hochladen dürfen nur VOGELE-Konten; für den Mittwald-Container genügt der Standard von 50 MB.
- **Kennungen** haben rund 62 Bit Zufall. Das reicht, weil jede Abfrage zusätzlich nach Projekt und Rechten filtert; Links für Kunden nutzen eigene Tokens mit 192 Bit.

## Nicht geprüft

- Docker-Image und Mittwald-Umgebung selbst (TLS, Proxy-Konfiguration). Nach dem ersten Deployment `curl -I https://<domain>/` auf HSTS und CSP prüfen.
- Lasttests.
