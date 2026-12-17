/**
 * Fragebogen-Datenmodell (gemeinsam für Server und Oberfläche, ohne Abhängigkeiten außer zod).
 */
import { z } from 'zod';

export const QUESTION_TYPES = {
  heading: 'Zwischenüberschrift',
  text: 'Kurze Antwort',
  textarea: 'Lange Antwort',
  single: 'Eine Auswahl',
  multi: 'Mehrfachauswahl',
  scale: 'Skala 1–5',
  yesno: 'Ja / Nein',
  date: 'Datum',
  email: 'E-Mail'
} as const;
export type QuestionType = keyof typeof QUESTION_TYPES;

export const questionSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(Object.keys(QUESTION_TYPES) as [QuestionType, ...QuestionType[]]),
  label: z.string().trim().min(1).max(500),
  help: z.string().max(1000).default(''),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(200)).max(30).default([])
}).superRefine((q, ctx) => {
  if ((q.type === 'single' || q.type === 'multi') && q.options.length < 2) {
    ctx.addIssue({ code: 'custom', message: `„${q.label}“ braucht mindestens zwei Antwortmöglichkeiten.`, path: ['options'] });
  }
});
export type Question = z.infer<typeof questionSchema>;

export const formInput = z.object({
  title: z.string().trim().min(1).max(200),
  intro: z.string().max(5000).default(''),
  thanks: z.string().max(2000).default('Vielen Dank für Ihre Antworten!'),
  questions: z.array(questionSchema).max(100).default([]),
  /** Datenschutzhinweis, dem vor dem Absenden zugestimmt werden muss (leer = keine Zustimmung nötig) */
  consentText: z.string().max(5000).default(''),
  /** Name abfragen? */
  askName: z.boolean().default(true),
  /** Antworten nach so vielen Tagen automatisch löschen (0 = nie) */
  retentionDays: z.number().int().min(0).max(3650).default(365)
});
/** Inhalt eines Fragebogens (ohne Link-Einstellungen) */
export type FormContent = z.infer<typeof formInput>;

export type FormInput = z.infer<typeof formInput>;

export type Answer = string | string[] | number | boolean | null;

/** Prüft Antworten gegen die Fragen. Gibt bereinigte Antworten oder eine Fehlermeldung zurück. */
export function validateAnswers(questions: Question[], raw: Record<string, unknown>): { ok: true; answers: Record<string, Answer> } | { ok: false; error: string } {
  const out: Record<string, Answer> = {};
  for (const q of questions) {
    if (q.type === 'heading') continue;
    const v = raw[q.id];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (q.required) return { ok: false, error: `Bitte „${q.label}“ beantworten.` };
      out[q.id] = null;
      continue;
    }
    switch (q.type) {
      case 'text': case 'textarea': {
        if (typeof v !== 'string') return { ok: false, error: `Ungültige Antwort bei „${q.label}“.` };
        out[q.id] = v.slice(0, q.type === 'text' ? 1000 : 20000);
        break;
      }
      case 'email': {
        if (typeof v !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { ok: false, error: `Bitte eine gültige E-Mail bei „${q.label}“ angeben.` };
        out[q.id] = v.slice(0, 300);
        break;
      }
      case 'date': {
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false, error: `Bitte ein Datum bei „${q.label}“ wählen.` };
        out[q.id] = v;
        break;
      }
      case 'single': {
        if (typeof v !== 'string' || !q.options.includes(v)) return { ok: false, error: `Ungültige Auswahl bei „${q.label}“.` };
        out[q.id] = v;
        break;
      }
      case 'multi': {
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !q.options.includes(x))) return { ok: false, error: `Ungültige Auswahl bei „${q.label}“.` };
        out[q.id] = [...new Set(v as string[])];
        break;
      }
      case 'scale': {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 5) return { ok: false, error: `Bitte einen Wert von 1 bis 5 bei „${q.label}“ wählen.` };
        out[q.id] = n;
        break;
      }
      case 'yesno': {
        if (typeof v !== 'boolean') return { ok: false, error: `Bitte Ja oder Nein bei „${q.label}“ wählen.` };
        out[q.id] = v;
        break;
      }
    }
  }
  return { ok: true, answers: out };
}

/** Antwort als lesbarer Text (CSV, Übersicht) */
export function answerText(a: Answer | undefined): string {
  if (a === null || a === undefined) return '';
  if (Array.isArray(a)) return a.join(', ');
  if (typeof a === 'boolean') return a ? 'Ja' : 'Nein';
  return String(a);
}

/** CSV mit Semikolon (Excel in Deutschland) und BOM */
export function toCsv(rows: string[][]): string {
  const esc = (s: string) => {
    // Formeln in Tabellenprogrammen entschärfen
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return '\ufeff' + rows.map((r) => r.map(esc).join(';')).join('\r\n') + '\r\n';
}
