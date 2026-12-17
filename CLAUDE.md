# Hinweise für Claude (und andere Entwickler)

- Sprache in Oberfläche, Fehlermeldungen, Kommentaren und Doku: Deutsch.
- `npm run check` muss grün sein, bevor etwas committet wird. Neue Funktionen bekommen Tests.
- **V-SPACE-Framework nicht ändern.** `modules/vspace/assets/framework/` ist eine eingefrorene Kopie; der Server prüft die Prüfsumme. Aktualisieren nur mit `npm run vspace:update -- <pfad>`. Inhalte entstehen ausschließlich über den CONFIG-Block.
- Module sprechen nur über `@vw/sdk` mit dem Kern. Keine Imports aus `apps/server` in `modules/*/src`.
- Modultabellen haben das Präfix `m_<modul>_`. Bereits ausgelieferte Migrationen nie ändern, sondern neue anhängen.
- Fehler an Nutzer: `HttpError` mit verständlicher deutscher Meldung.
- Keine Geheimnisse ins Repository (`.env`, Schlüssel). Der Claude-Schlüssel liegt verschlüsselt in der Datenbank oder in der Umgebung.
