# Betrieb auf Mittwald (einmalige Einrichtung durch den Admin)

Der Workspace läuft als ein Docker-Container im Mittwald-Container-Hosting. Alles danach (Konten, Projekte, Kundenlinks, Claude) wird in der Oberfläche erledigt.

> Befehle und Menünamen von Mittwald können sich ändern. Maßgeblich ist die Mittwald-Dokumentation zu „Container“ (developer.mittwald.de).

## 1. Image-Zugriff

Das Repository ist privat, also auch das Image in der GitHub Container Registry (`ghcr.io/mhvogele/vogele-workspace`).

1. Auf GitHub einen Fine-grained oder Classic Token mit `read:packages` erstellen.
2. In Mittwald eine Registry hinterlegen: Host `ghcr.io`, Benutzer = GitHub-Name, Passwort = Token
   (mStudio → Projekt → Container → Registries, oder `mw registry create`).

Erstes Image: einmal ein Release erstellen (`npm run release -- patch`, `git push --follow-tags`) oder lokal bauen und pushen.

## 2. Container anlegen

- Image: `ghcr.io/mhvogele/vogele-workspace:latest` (oder eine feste Version)
- Port: `3000`
- Volume: ein Projekt-Volume nach `/data` einhängen (dort liegen Datenbank und Dateien; Mittwald sichert Projekt-Volumes)
- Umgebungsvariablen (siehe `.env.example`):
  - `PUBLIC_URL=https://workspace.vogele.io`
  - `APP_SECRET=` lange Zufallszeichenkette (`openssl rand -base64 48`), **danach nie mehr ändern**
  - `ADMIN_EMAIL=mh@vogele.io`
  - optional `ANTHROPIC_API_KEY` (alternativ später in der Verwaltung)
  - optional `NODE_OPTIONS=--max-old-space-size=<MB>`: Speichergrenze, etwa drei Viertel des Container-Speichers (Standard im Image: 768 für 1 GB)
  - optional `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` für E-Mail-Benachrichtigungen (alternativ in der Verwaltung unter „E-Mail-Versand“)

### Proxy und Client-IP

Auf Mittwald steht ein Proxy vor dem Container. `TRUST_PROXY_HOPS=1` (Standard) übernimmt die Client-IP aus dem letzten Eintrag von `X-Forwarded-For`, aber nur wenn die Verbindung aus einem privaten Netz kommt. Steht der Server ohne Proxy im Internet, `TRUST_PROXY_HOPS=0` setzen. Die IP wird für die Login-Bremse und das Freigabe-Protokoll gebraucht.

## 3. Domain

Subdomain (z. B. `workspace.vogele.io`) im mStudio anlegen und auf den Container, Port 3000, zeigen lassen
(`mw domain virtualhost create`). HTTPS-Zertifikat stellt Mittwald automatisch aus.

## 4. Erster Start

Im Container-Log steht nach dem Start:

```
{"msg":"Erster Admin angelegt. Passwort über diesen Link setzen (7 Tage gültig):","email":"mh@vogele.io","link":"https://workspace.vogele.io/einrichten/…"}
```

Link öffnen, Passwort setzen, fertig. Weitere Mitarbeiter legt der Admin unter **Verwaltung → Konto anlegen** an.
Den Link aus dem Log danach nicht weitergeben; er ist nach Benutzung ungültig.

## 5. Automatische Updates (optional, empfohlen)

In GitHub unter Settings → Secrets → Actions hinterlegen:

| Secret | Wert |
|---|---|
| `MITTWALD_API_TOKEN` | API-Token aus dem mStudio (Profil → API-Tokens) |
| `MITTWALD_PROJECT_ID` | Projekt-ID (z. B. `p-abc123`) |
| `MITTWALD_CONTAINER_ID` | ID des Containers (`mw container list`) |

Dann setzt jedes Release den Container automatisch auf das neue Image und startet ihn neu.
Ohne diese Secrets: im mStudio das Image-Tag ändern bzw. „neu erstellen mit Pull“.

## 6. Sicherung

- Mittwald sichert das Projekt-Volume.
- Zusätzlich legt der Workspace vor jedem Update mit Datenbank-Änderung eine Kopie in `/data/backups/` an.
- Für eine eigene Sicherung genügt eine Kopie von `/data` (bei gestopptem Container oder mit `sqlite3 .backup`).

## 7. Prüfen

- `https://workspace.vogele.io/api/health` → `{"ok":true,"version":"…"}`
- Container-Log: eine JSON-Zeile je Ereignis (Start, Migrationen, Wartung).
