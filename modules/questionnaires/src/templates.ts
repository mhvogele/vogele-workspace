/**
 * Mitgelieferte Fragebogen-Vorlagen. Eigene Vorlagen speichert VOGELE im Workspace
 * („Als Vorlage speichern“); diese hier sind fest im Code und für alle Projekte da.
 */
import type { FormContent, Question } from './schema';
import { withDefaults } from './schema';

/** Eine Fragebogen-Vorlage (mitgeliefert oder selbst gespeichert). */
export interface Template {
  id: string;
  title: string;
  description: string;
  builtin: boolean;
  content: FormContent;
}

let n = 0;
/** Frage mit fortlaufender Kennung */
const q = (x: Partial<Question> & Pick<Question, 'type'>): Question => withDefaults({ id: `k${++n}`, ...x });
const head = (label: string, help = '') => q({ type: 'heading', label, help });
const yes = (label: string, help = '') => q({ type: 'yesno', label, help });
/** Folgefrage, die nur bei „Ja“ auf die vorige Ja/Nein-Frage erscheint */
const ifYes = (src: Question, x: Partial<Question> & Pick<Question, 'type'>) => q({ ...x, showIf: { questionId: src.id, anyOf: ['Ja'] } });

const blog = yes('Soll es einen Blog / News- oder Magazin-Bereich geben?');
const career = yes('Soll es einen Karrierebereich geben?');
const downloads = yes('Wird ein Downloadbereich gebraucht?');
const roles = yes('Wird eine Benutzerverwaltung / ein Rollensystem gebraucht?');

/** Nach der „Checkliste Webprojekte“ (Fragebogen Website / Kickoff) */
const kickoff: FormContent = {
  title: 'Fragebogen Website / Kickoff',
  intro:
    '<p>Mit diesem Fragebogen klären wir die Grundlagen für Ihre neue Website: Angebot, Ziele, Struktur, Gestaltung und Technik. <strong>Nicht alles muss sofort beantwortet sein</strong> – offene Punkte besprechen wir gemeinsam im Kickoff.</p>',
  thanks: 'Vielen Dank! Wir melden uns zur Vorbereitung des Kickoffs.',
  consentText:
    'Ich bin damit einverstanden, dass meine Angaben zur Bearbeitung dieses Projekts von der VOGELE GmbH gespeichert werden. Die Daten werden nach Ablauf der Frist automatisch gelöscht.',
  askName: true,
  retentionDays: 365,
  questions: [
    q({ type: 'page', label: 'Grundlegendes' }),
    head('1. Was bietet der Kunde an?'),
    q({ type: 'text', label: 'Geschäftsbereich' }),
    q({ type: 'single', label: 'Für wen ist das Angebot?', options: ['B2B', 'B2C', 'B2B & B2C'] }),
    q({ type: 'textarea', label: 'USP: Was unterscheidet das Angebot vom Wettbewerb?' }),
    head('2. Ziele'),
    q({ type: 'textarea', label: 'Zielvorgaben des Kunden' }),
    q({ type: 'textarea', label: 'Interne Zielvorgaben' }),
    q({ type: 'textarea', label: 'Primäre Zielgruppe' }),
    q({ type: 'textarea', label: 'Welches Problem lösen wir für die Nutzer?' }),
    head('3. Aufbau, Struktur und Umfang'),
    q({ type: 'textarea', label: 'Welche Struktur soll die Seite haben?' }),
    q({
      type: 'number',
      label: 'Geschätzte Anzahl Unterseiten',
      help: 'ohne rechtliche Seiten (Impressum, Datenschutz …)',
      min: 1,
      max: 1000
    }),
    head('4. Ansprechpartner'),
    q({ type: 'text', label: 'Wer ist Projektleiter (Ansprechpartner beim Kunden)?' }),
    q({ type: 'text', label: 'Wer ist für die inhaltliche Abnahme (Texte, Bilder, Struktur) verantwortlich?' }),
    head('5. Look & Feel'),
    q({
      type: 'multi',
      label: 'Welche Anmutung passt?',
      options: ['Minimalistisch, simpel, reduziert', 'Verspielt, laut, frech', 'Seriös, nahbar'],
      allowOther: true
    }),
    q({ type: 'textarea', label: 'Referenzseiten, die gefallen (und warum)?' }),
    q({ type: 'textarea', label: 'Wichtigste Wettbewerber und deren Websites?' }),

    q({ type: 'page', label: 'Technische Anforderungen' }),
    head('1. Formulare'),
    q({
      type: 'multi',
      label: 'Welche Formulare werden gebraucht?',
      options: ['Simples Kontaktformular', 'Gestaffelte Abfrage (Kurzfragebogen)'],
      allowOther: true
    }),
    q({ type: 'textarea', label: 'Welche Felder und Anforderungen?' }),
    head('2. Mehrsprachigkeit'),
    q({ type: 'text', label: 'Welche Sprachen soll die Website haben?' }),
    q({
      type: 'single',
      label: 'Wer ist für die Übersetzung zuständig?',
      options: ['Texte werden vom Kunden gestellt', 'Texte werden von der Agentur erstellt und vom Kunden abgenommen']
    }),
    head('3. Integration von Drittservices'),
    q({ type: 'textarea', label: 'Welche Dienste sollen eingebunden werden?', help: 'z. B. Doctolib, Flowfact, Brevo, Ticketing' }),
    head('4. Blog / News / Magazin'),
    blog,
    ifYes(blog, { type: 'text', label: 'Welche Kategorien soll das Beitragssystem haben?' }),
    head('5. Karrierebereich'),
    career,
    ifYes(career, {
      type: 'multi',
      label: 'Was gehört zum Karrierebereich?',
      options: [
        'Einbindung externes Recruiting-Tool (z. B. B-ITE)',
        'Unterseiten für einzelne Stellen',
        'Bewerbung via Formular',
        'Bewerbung via Mail',
        'Bewerbung via WhatsApp',
        'Firmenvorstellung und Benefits'
      ]
    }),
    head('6. Downloadbereich'),
    downloads,
    ifYes(downloads, { type: 'multi', label: 'Welche Downloads?', options: ['Zertifikate', 'Preislisten', 'Kataloge'], allowOther: true }),
    head('7. Benutzerverwaltung / Rollensystem'),
    roles,
    ifYes(roles, { type: 'textarea', label: 'Welche Rollen soll es geben, und wer pflegt neue Nutzer ein?' }),
    head('8. Tracking mit Bericht'),
    q({
      type: 'single',
      label: 'Welches Tracking?',
      options: ['Matomo (deutscher Server, DSGVO-konform)', 'Google Analytics', 'Kein Tracking']
    }),
    head('9. Barrierefreiheit (BFSG)'),
    yes(
      'Fällt der Kunde unter das Barrierefreiheitsstärkungsgesetz?',
      'Info: B2C, mehr als 10 Mitarbeitende oder mehr als 2 Mio. € Umsatz'
    ),
    head('10. Weitere Funktionen'),
    q({
      type: 'multi',
      label: 'Welche weiteren Funktionen?',
      options: ['Chatbot / WhatsApp Business / Chat', 'Einbindung Social-Media-Feed', 'Google Maps', 'Newsletter-Anmeldung'],
      allowOther: true
    }),
    head('11. Hosting'),
    yes('Ist die Domain bereits vorhanden?'),
    q({
      type: 'single',
      label: 'Wie soll gehostet werden?',
      options: [
        'Übernahme des bestehenden Hostings (Kunde)',
        'Neubuchung auf Empfehlung von VOGELE, Abwicklung durch Kunde',
        'Hosting durch VOGELE'
      ]
    }),
    head('12. Wartung & Pflege'),
    q({ type: 'textarea', label: 'Wer pflegt die Website nach dem Launch, und ist ein Wartungsvertrag gewünscht?' }),
    head('13. Zeitplan'),
    q({ type: 'date', label: 'Geplanter Launch' }),
    head('14. SEO'),
    q({ type: 'textarea', label: 'Bestehende Rankings / Keywords, die erhalten bleiben müssen?' }),
    yes('Sind Weiterleitungen (Redirects) von der alten Seite nötig?'),
    q({ type: 'single', label: 'SEO-Betreuung', options: ['Teil des Projekts', 'Separat'] }),
    q({ type: 'textarea', label: 'Wichtige Keywords' })
  ]
};

/** Mitgelieferte Vorlagen, z. B. „Fragebogen Website / Kickoff“. */
export const BUILTIN_TEMPLATES: Template[] = [
  {
    id: 'builtin-kickoff',
    title: 'Fragebogen Website / Kickoff',
    description: 'Nach der Checkliste Webprojekte: Angebot, Ziele, Struktur, Look & Feel, Technik, Hosting, SEO.',
    builtin: true,
    content: kickoff
  }
];
