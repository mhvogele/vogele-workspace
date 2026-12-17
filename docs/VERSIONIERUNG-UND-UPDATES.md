# Versionierung und Updates

Kurz: **Code ändern → Pull Request → mergen → `npm run release` → `git push --follow-tags` → fertig.**
GitHub baut das Image, Mittwald startet den Container mit der neuen Version, die Datenbank wird vorher gesichert und automatisch migriert. Niemand kopiert Dateien per FTP.

## Versionsnummern

`MAJOR.MINOR.PATCH` (SemVer), steht in `package.json` und unten in der Oberfläche.

| Teil | Wann | Beispiel |
|---|---|---|
| PATCH | Fehler behoben, Texte, kleine Verbesserungen | 0.1.0 → 0.1.1 |
| MINOR | neue Funktion oder neues Modul, alles Alte geht weiter | 0.1.1 → 0.2.0 |
| MAJOR | etwas, das manuelle Schritte braucht (z. B. neue Pflicht-Umgebungsvariable) | 0.2.0 → 1.0.0 |

Module haben eine eigene Versionsnummer (`version` im Modul), die in der Verwaltung angezeigt wird.
Das V-SPACE-Framework hat seine eigene Version (z. B. `v02`) in `modules/vspace/assets/FRAMEWORK.json`.

## Branches

- `main` ist immer auslieferbar. Direkt auf `main` wird nicht gearbeitet.
- Jede Änderung auf einem eigenen Branch (`feature/…`, `fix/…`) und als Pull Request.
- Die CI prüft jeden Push: Typen, alle Tests, Build, Browser-Durchstich. Rot = nicht mergen.

## Ablauf für ein Update

1. **Branch anlegen und ändern.** Eintrag in `CHANGELOG.md` unter `## [Unveröffentlicht]` (Neu / Geändert / Behoben).
2. **Lokal prüfen:** `npm run check`.
3. **Pull Request** öffnen, CI abwarten, mergen.
4. **Release erstellen** (auf `main`, sauberer Stand):
   ```bash
   git checkout main && git pull
   npm run release -- patch        # oder minor / major
   git push --follow-tags
   ```
   Das Skript prüft alles noch einmal, erhöht die Version, schreibt das Datum ins CHANGELOG und setzt den Tag `vX.Y.Z`.
5. **GitHub Actions (Release)** baut das Docker-Image `ghcr.io/mhvogele/vogele-workspace:X.Y.Z` (und `:latest`),
   legt ein GitHub-Release mit den CHANGELOG-Einträgen an und – wenn eingerichtet – startet den Mittwald-Container mit dem neuen Image.
6. **Beim Start** des neuen Containers:
   - Gibt es neue Datenbank-Migrationen, wird vorher automatisch eine Sicherung angelegt (`/data/backups/vor-update-….sqlite`).
   - Migrationen laufen in Transaktionen. Schlägt eine fehl, startet der Server nicht und die Datenbank bleibt unverändert.
7. **Prüfen:** unten in der Oberfläche steht die neue Versionsnummer; `https://<domain>/api/health` zeigt sie auch.

## Zurück zur vorherigen Version

Mittwald-Container auf das vorherige Image setzen (`mw container update <id> --image ghcr.io/mhvogele/vogele-workspace:<alte-version> --recreate`
oder im mStudio). Wenn die neue Version Migrationen hatte: vorher die Sicherung aus `/data/backups/` zurückspielen
(Container stoppen, Datei nach `/data/workspace.sqlite` kopieren, starten).
Migrationen sind so geschrieben, dass sie nur hinzufügen (neue Tabellen/Spalten); eine ältere Version läuft deshalb meist auch ohne Rückspielen.

## Regeln für Datenbank-Änderungen

- Eine ausgelieferte Migration wird **nie** geändert. Änderungen kommen als neue Migration (`002-…`).
- Lieber hinzufügen als umbenennen oder löschen. Spalten löschen erst, wenn keine Version mehr sie liest.
- Jede neue Migration hat einen Test (die Testumgebung führt alle Migrationen aus).

## V-SPACE-Framework aktualisieren

Das Framework wird im eigenen Repository `v-space-framework` weiterentwickelt. Im Workspace ist es eingefroren und kann über die Oberfläche nicht verändert werden.

```bash
git -C ../v-space-framework pull
npm run vspace:update -- ../v-space-framework
npm test                        # prüft Prüfsumme, CONFIG-Block, TEAM, Auslieferung
git add modules/vspace && git commit -m "V-SPACE-Framework vXX"
```

Danach normal releasen (MINOR). Bestehende Präsentationen nutzen sofort das neue Framework, weil nur ihr Inhalt (CONFIG) gespeichert ist.
Neue Teammitglieder kommen so auch in den Workspace: im Framework im `TEAM`-Block ergänzen, dann übernehmen.

## Was nicht in Updates gehört

`.env`, Schlüssel, Kundendaten, die Datenbank. Diese liegen nur auf dem Server (Volume `/data`).
