/**
 * Fragebogen-Datenmodell (gemeinsam für Server und Oberfläche, ohne Abhängigkeiten außer zod).
 */
import { z } from 'zod';

/** Alle Fragetypen mit Bezeichnung für den Baukasten. */
export const QUESTION_TYPES = {
  page: 'Neue Seite',
  heading: 'Zwischenüberschrift / Hinweis',
  text: 'Kurze Antwort',
  textarea: 'Lange Antwort',
  number: 'Zahl',
  email: 'E-Mail',
  date: 'Datum',
  yesno: 'Ja / Nein',
  single: 'Eine Auswahl',
  dropdown: 'Auswahlliste',
  multi: 'Mehrfachauswahl',
  scale: 'Bewertungsskala',
  nps: 'Weiterempfehlung (0–10)',
  matrix: 'Matrix',
  ranking: 'Rangfolge'
} as const;
/** Kennung eines Fragetyps. */
export type QuestionType = keyof typeof QUESTION_TYPES;

/** Typen ohne Antwort (Gliederung) */
export const isLayout = (t: QuestionType) => t === 'page' || t === 'heading';
/** Typen mit Antwortmöglichkeiten */
export const hasOptions = (t: QuestionType) => t === 'single' || t === 'dropdown' || t === 'multi' || t === 'matrix' || t === 'ranking';

/** Bedingung: Frage nur zeigen, wenn eine frühere Frage eine der Antworten hat */
export const conditionSchema = z.object({
  questionId: z.string().min(1).max(40),
  /** Antworten als Text: Option, „Ja“/„Nein“, Zahl */
  anyOf: z.array(z.string().max(200)).min(1).max(30)
});
/** Bedingung „nur zeigen, wenn …“ für eine Frage oder Seite. */
export type Condition = z.infer<typeof conditionSchema>;

/** Schema einer Frage (alle Typen in einem Objekt, nicht benötigte Felder bleiben leer). */
export const questionSchema = z
  .object({
    id: z.string().min(1).max(40),
    type: z.enum(Object.keys(QUESTION_TYPES) as [QuestionType, ...QuestionType[]]),
    label: z.string().trim().max(500).default(''),
    help: z.string().max(2000).default(''),
    required: z.boolean().default(false),
    /** Antwortmöglichkeiten (Auswahl, Rangfolge) bzw. Spalten (Matrix) */
    options: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
    /** Zeilen der Matrix */
    rows: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
    /** „Sonstiges“ mit eigenem Text (Auswahl, Mehrfachauswahl) */
    allowOther: z.boolean().default(false),
    /** Zahl: Grenzen; Skala: von/bis */
    min: z.number().int().min(-1_000_000_000).max(1_000_000_000).nullable().default(null),
    max: z.number().int().min(-1_000_000_000).max(1_000_000_000).nullable().default(null),
    /** Skala/NPS: Beschriftung der Enden */
    minLabel: z.string().max(80).default(''),
    maxLabel: z.string().max(80).default(''),
    showIf: conditionSchema.nullable().default(null)
  })
  .superRefine((q, ctx) => {
    if (!isLayout(q.type) && !q.label) ctx.addIssue({ code: 'custom', message: 'Jede Frage braucht einen Text.', path: ['label'] });
    if (q.type === 'heading' && !q.label && !q.help)
      ctx.addIssue({ code: 'custom', message: 'Zwischenüberschrift ohne Text.', path: ['label'] });
    if ((q.type === 'single' || q.type === 'dropdown' || q.type === 'multi' || q.type === 'ranking') && q.options.length < 2) {
      ctx.addIssue({ code: 'custom', message: `„${q.label}“ braucht mindestens zwei Antwortmöglichkeiten.`, path: ['options'] });
    }
    if (q.type === 'matrix' && (q.rows.length < 1 || q.options.length < 2)) {
      ctx.addIssue({ code: 'custom', message: `„${q.label}“ braucht mindestens eine Zeile und zwei Spalten.`, path: ['rows'] });
    }
    if (q.type === 'scale') {
      const lo = q.min ?? 1,
        hi = q.max ?? 5;
      if (lo < 0 || hi > 10 || hi - lo < 1)
        ctx.addIssue({ code: 'custom', message: `Skala „${q.label}“: von 0 bis höchstens 10.`, path: ['max'] });
    }
    if (q.type === 'number' && q.min !== null && q.max !== null && q.min > q.max) {
      ctx.addIssue({ code: 'custom', message: `„${q.label}“: Mindestwert ist größer als der Höchstwert.`, path: ['min'] });
    }
  });
/** Eine Frage im Fragebogen. */
export type Question = z.infer<typeof questionSchema>;

/** Standardwerte einer Frage (auch für ältere, gespeicherte Fragen ohne die neuen Felder) */
const QUESTION_DEFAULTS = {
  label: '',
  help: '',
  required: false,
  options: [] as string[],
  rows: [] as string[],
  allowOther: false,
  min: null,
  max: null,
  minLabel: '',
  maxLabel: '',
  showIf: null
};

/** Ergänzt fehlende Felder (z. B. Fragen aus einer früheren Version) */
export function withDefaults(q: Partial<Question> & Pick<Question, 'id' | 'type'>): Question {
  return { ...QUESTION_DEFAULTS, ...q } as Question;
}
/** Bringt gespeicherte Fragen (auch ältere Fassungen) in die aktuelle Form. */
export const normalizeQuestions = (qs: unknown): Question[] =>
  Array.isArray(qs) ? qs.filter((q) => q && typeof q === 'object' && 'id' in q && 'type' in q).map((q) => withDefaults(q as Question)) : [];

/** Neue Frage mit sinnvollen Vorgaben für den Baukasten */
export function newQuestion(id: string, type: QuestionType): Question {
  const base = withDefaults({ id, type, label: type === 'page' ? '' : type === 'heading' ? 'Abschnitt' : 'Neue Frage' });
  if (type === 'single' || type === 'dropdown' || type === 'multi' || type === 'ranking')
    base.options = ['Option 1', 'Option 2', 'Option 3'];
  if (type === 'matrix') {
    base.rows = ['Aussage 1', 'Aussage 2'];
    base.options = ['trifft nicht zu', 'teils', 'trifft zu'];
  }
  if (type === 'scale') {
    base.min = 1;
    base.max = 5;
    base.minLabel = 'gar nicht';
    base.maxLabel = 'sehr';
  }
  if (type === 'nps') {
    base.label = 'Wie wahrscheinlich ist es, dass Sie uns weiterempfehlen?';
    base.minLabel = 'unwahrscheinlich';
    base.maxLabel = 'sehr wahrscheinlich';
  }
  return base;
}

/** Zählt die echten Fragen (ohne Seiten und Überschriften) */
export const questionCount = (qs: Question[]) => qs.filter((q) => !isLayout(q.type)).length;

/** Mögliche Werte einer Frage für Bedingungen */
export function conditionChoices(q: Question): string[] {
  if (q.type === 'yesno') return ['Ja', 'Nein'];
  if (q.type === 'single' || q.type === 'dropdown' || q.type === 'multi') return q.options;
  if (q.type === 'scale' || q.type === 'nps') {
    const [lo, hi] = scaleRange(q);
    return Array.from({ length: hi - lo + 1 }, (_, i) => String(lo + i));
  }
  return [];
}

/** Grenzen einer Skala */
export const scaleRange = (q: Pick<Question, 'type' | 'min' | 'max'>): [number, number] =>
  q.type === 'nps' ? [0, 10] : [q.min ?? 1, q.max ?? 5];

/** Antwort als Vergleichswerte für Bedingungen */
function condValues(a: Answer | undefined): string[] {
  if (a === null || a === undefined) return [];
  if (Array.isArray(a)) return a.map(String);
  if (typeof a === 'boolean') return [a ? 'Ja' : 'Nein'];
  if (typeof a === 'object') return Object.values(a).map(String);
  return [String(a)];
}

/** Ist die Frage bei diesen Antworten sichtbar? (Bedingungen dürfen nur auf frühere Fragen zeigen) */
export function isVisible(q: Question, answers: Record<string, unknown>, questions: Question[]): boolean {
  if (!q.showIf) return true;
  const src = questions.find((x) => x.id === q.showIf!.questionId);
  if (!src) return true;
  if (!isVisible(src, answers, questions)) return false;
  const have = condValues(answers[src.id] as Answer);
  return q.showIf.anyOf.some((v) => have.includes(v));
}

/** Fragen in Seiten aufteilen (Typ „page“ beginnt eine neue Seite) */
export function pagesOf(questions: Question[]): { page: Question | null; items: Question[] }[] {
  const out: { page: Question | null; items: Question[] }[] = [{ page: null, items: [] }];
  for (const q of questions) {
    if (q.type === 'page') out.push({ page: q, items: [] });
    else out[out.length - 1].items.push(q);
  }
  return out.filter((p, i) => i > 0 || p.items.length > 0);
}

/** Schema eines Fragebogens beim Speichern. */
export const formInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    intro: z.string().max(5000).default(''),
    thanks: z.string().max(2000).default('Vielen Dank für Ihre Antworten!'),
    questions: z.array(questionSchema).max(200).default([]),
    /** Datenschutzhinweis, dem vor dem Absenden zugestimmt werden muss (leer = keine Zustimmung nötig) */
    consentText: z.string().max(5000).default(''),
    /** Name abfragen? */
    askName: z.boolean().default(true),
    /** Antworten nach so vielen Tagen automatisch löschen (0 = nie) */
    retentionDays: z.number().int().min(0).max(3650).default(365)
  })
  .superRefine((f, ctx) => {
    // Bedingungen dürfen nur auf frühere, beantwortbare Fragen zeigen (keine Schleifen)
    f.questions.forEach((q, i) => {
      if (!q.showIf) return;
      const j = f.questions.findIndex((x) => x.id === q.showIf!.questionId);
      if (j < 0 || j >= i || isLayout(f.questions[j].type))
        ctx.addIssue({
          code: 'custom',
          message: `Die Bedingung bei „${q.label || 'Seite'}“ muss sich auf eine frühere Frage beziehen.`,
          path: ['questions', i, 'showIf']
        });
    });
  });
/** Inhalt eines Fragebogens (ohne Link-Einstellungen) */
export type FormContent = z.infer<typeof formInput>;

/** Fragebogen beim Speichern. */
export type FormInput = z.infer<typeof formInput>;

/** Matrix: Zeile -> gewählte Spalte */
export type Answer = string | string[] | number | boolean | Record<string, string> | null;

/** Prüft Antworten gegen die Fragen. Gibt bereinigte Antworten oder eine Fehlermeldung zurück. */
export function validateAnswers(
  questions: Question[],
  raw: Record<string, unknown>
): { ok: true; answers: Record<string, Answer> } | { ok: false; error: string } {
  const out: Record<string, Answer> = {};
  const bad = (q: Question, msg = `Ungültige Antwort bei „${q.label}“.`) => ({ ok: false as const, error: msg });
  for (const q of questions) {
    if (isLayout(q.type)) continue;
    // Ausgeblendete Fragen (Bedingung nicht erfüllt): keine Pflicht, Antwort verwerfen
    if (!isVisible(q, { ...raw, ...out }, questions)) {
      out[q.id] = null;
      continue;
    }
    const v = raw[q.id];
    const empty =
      v === undefined ||
      v === null ||
      v === '' ||
      (Array.isArray(v) && v.length === 0) ||
      (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);
    if (empty) {
      if (q.required) return { ok: false, error: `Bitte „${q.label}“ beantworten.` };
      out[q.id] = null;
      continue;
    }
    const other = (x: unknown) => q.allowOther && typeof x === 'string' && x.trim().length > 0 && x.length <= 500;
    switch (q.type) {
      case 'text':
      case 'textarea': {
        if (typeof v !== 'string') return bad(q);
        out[q.id] = v.slice(0, q.type === 'text' ? 1000 : 20000);
        break;
      }
      case 'email': {
        if (typeof v !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
          return bad(q, `Bitte eine gültige E-Mail bei „${q.label}“ angeben.`);
        out[q.id] = v.slice(0, 300);
        break;
      }
      case 'date': {
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad(q, `Bitte ein Datum bei „${q.label}“ wählen.`);
        out[q.id] = v;
        break;
      }
      case 'number': {
        const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN;
        if (!Number.isFinite(n)) return bad(q, `Bitte eine Zahl bei „${q.label}“ angeben.`);
        if (q.min !== null && n < q.min) return bad(q, `„${q.label}“: mindestens ${q.min}.`);
        if (q.max !== null && n > q.max) return bad(q, `„${q.label}“: höchstens ${q.max}.`);
        out[q.id] = n;
        break;
      }
      case 'single':
      case 'dropdown': {
        if (typeof v !== 'string' || !(q.options.includes(v) || (q.type === 'single' && other(v))))
          return bad(q, `Ungültige Auswahl bei „${q.label}“.`);
        out[q.id] = v.trim();
        break;
      }
      case 'multi': {
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !(q.options.includes(x) || other(x))))
          return bad(q, `Ungültige Auswahl bei „${q.label}“.`);
        if (v.filter((x) => !q.options.includes(x as string)).length > 1) return bad(q);
        out[q.id] = [...new Set((v as string[]).map((x) => x.trim()))];
        break;
      }
      case 'ranking': {
        if (
          !Array.isArray(v) ||
          v.length !== q.options.length ||
          new Set(v).size !== v.length ||
          v.some((x) => !q.options.includes(x as string))
        )
          return bad(q, `Bitte alle Punkte bei „${q.label}“ in eine Reihenfolge bringen.`);
        out[q.id] = v as string[];
        break;
      }
      case 'matrix': {
        if (typeof v !== 'object' || Array.isArray(v)) return bad(q);
        const m: Record<string, string> = {};
        for (const [row, col] of Object.entries(v as Record<string, unknown>)) {
          if (!q.rows.includes(row) || typeof col !== 'string' || !q.options.includes(col)) return bad(q);
          m[row] = col;
        }
        if (q.required && q.rows.some((r) => !m[r])) return bad(q, `Bitte jede Zeile bei „${q.label}“ beantworten.`);
        out[q.id] = m;
        break;
      }
      case 'scale':
      case 'nps': {
        const [lo, hi] = scaleRange(q);
        const n = Number(v);
        if (!Number.isInteger(n) || n < lo || n > hi) return bad(q, `Bitte einen Wert von ${lo} bis ${hi} bei „${q.label}“ wählen.`);
        out[q.id] = n;
        break;
      }
      case 'yesno': {
        if (typeof v !== 'boolean') return bad(q, `Bitte Ja oder Nein bei „${q.label}“ wählen.`);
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
  if (typeof a === 'object')
    return Object.entries(a)
      .map(([r, c]) => `${r}: ${c}`)
      .join('; ');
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
