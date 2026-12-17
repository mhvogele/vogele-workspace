/**
 * Testfälle für Funktionen, die es im Workspace noch nicht gibt (Module „Texte“ und „Sitemap“,
 * Verlauf und Anwesenheitsanzeige). Sie stehen hier als Vorgabe und werden mit der Funktion umgesetzt.
 */
import { describe, it } from 'vitest';

describe('Modul Texte (ausstehend)', () => {
  it.todo('X-01: Kunde mit edit ändert einen Textblock, Verlauf zeigt Linkname und Zeit');
  it.todo('X-02: Kunde mit view ändert einen Textblock → 403');
  it.todo('X-03: HTML/Script im Text wird bereinigt');
  it.todo('X-04: Anhang am Block (Bild, PDF, DOCX bis 25 MB), größer oder falscher Typ abgelehnt');
  it.todo('X-05: Export Word, PDF, Markdown enthält nur Texte dieses Projekts');
  it.todo('X-06: neues Projekt aus Blaupause kopiert nur die Struktur');
  it.todo('G-05: Textblock mit altem Stand speichern → 409, keine Fassung geht verloren');
  it.todo('G-06: Änderungen an verschiedenen Blöcken derselben Seite bleiben beide erhalten');
});

describe('Modul Sitemap (ausstehend)', () => {
  it.todo('S-01: Kunde legt Seite an, verschiebt oder löscht sie → 403');
  it.todo('S-02: Kunde ergänzt Text zu einer Seite, Struktur bleibt');
  it.todo('S-03: Seite mit Kundentext löschen: Nachfrage, Text im Verlauf wiederherstellbar');
  it.todo('S-04: Seite unter sich selbst oder eigenes Kind verschieben → abgelehnt');
  it.todo('G-07: Seite verschieben, während der Kunde Text schreibt: Text hängt an der Seite am neuen Ort');
});

describe('Verlauf und Anwesenheit (ausstehend)', () => {
  it.todo('G-15: ältere Fassung wiederherstellen erzeugt neue Revision, alte bleiben im Verlauf');
  it.todo('G-16: B sieht, dass A dieselbe Notiz bzw. denselben Block geöffnet hat');
});
