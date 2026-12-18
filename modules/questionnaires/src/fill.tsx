/**
 * Fragebogen im VOGELE-Briefbogen: Ausfüllen (Seiten, Bedingungen, alle Fragetypen)
 * und Druckansicht (leer oder mit Antworten, „Als PDF speichern“ über den Browser).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RichView } from '@vw/ui';
import { type Answer, answerText, isLayout, isVisible, pagesOf, type Question, scaleRange } from './schema';
import './questionnaires.css';

/** Kopf- und Fußgrafik des Briefbogens (öffentliche Route des Moduls) */
const BRAND = '/api/public/m/questionnaires/brand';

/** Fragebogen in der Form, die das Ausfüll-Formular braucht. */
export interface FillableForm {
  title: string;
  intro: string;
  questions: Question[];
  consentText: string;
  thanks?: string;
}
/** Eingesandte Antworten (website = Honigtopf-Feld gegen Bots). */
export interface Submission {
  answers: Record<string, unknown>;
  consent: boolean;
  name: string;
  website: string;
}

const msgOf = (e: unknown) => (e ? (e instanceof Error ? e.message : String(e)) : '');
const isEmpty = (v: unknown) =>
  v === undefined ||
  v === null ||
  v === '' ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);

/** Weißes Blatt mit Kopf und Fuß des Briefbogens */
export function Paper({ children }: { children: ReactNode }) {
  return (
    <div className="qf-paper">
      <img className="qf-head" src={`${BRAND}/kopf.png`} alt="VOGELE – 25 Jahre" />
      <div className="qf-body">{children}</div>
      <img className="qf-foot" src={`${BRAND}/fuss.png`} alt="VOGELE GmbH · Theodor-Heuss-Straße 22 · 89340 Leipheim · vogele.io" />
    </div>
  );
}

/** Dankeseite nach dem Absenden, im Briefbogen. */
export function ThanksPaper({ text }: { text: string }) {
  return (
    <Paper>
      <h1>{text}</h1>
      <p>Ihre Antworten sind bei uns angekommen. Sie können dieses Fenster jetzt schließen.</p>
    </Paper>
  );
}

/** Ausfüllen mit Seiten, Fortschritt und Bedingungen */
export function FillForm({
  form,
  onSubmit,
  busy,
  error,
  needName,
  preview
}: {
  form: FillableForm;
  onSubmit: (s: Submission) => void;
  busy?: boolean;
  error?: unknown;
  needName: boolean;
  preview?: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [consent, setConsent] = useState(false);
  const [name, setName] = useState('');
  const [website, setWebsite] = useState('');
  const [step, setStep] = useState(0);
  const [hint, setHint] = useState('');
  // Nach dem Blättern an den Anfang des Blatts (auch in der Vorschau-Ebene)
  const toTop = () => setTimeout(() => document.querySelector('.qf-paper')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  const set = (id: string, v: unknown) => {
    setHint('');
    setAnswers((a) => ({ ...a, [id]: v }));
  };

  const pages = useMemo(() => pagesOf(form.questions), [form.questions]);
  // Nur Seiten mit sichtbarem Inhalt zählen
  const visiblePages = pages
    .map((p) => ({ ...p, items: p.items.filter((q) => isVisible(q, answers, form.questions)) }))
    .filter((p) => (!p.page || isVisible(p.page, answers, form.questions)) && (p.items.length > 0 || !!p.page?.label));
  const total = Math.max(visiblePages.length, 1);
  const at = Math.min(step, total - 1);
  const page = visiblePages[at];
  const last = at === total - 1;

  const missing = (items: Question[]) =>
    items.find(
      (q) =>
        !isLayout(q.type) &&
        q.required &&
        (isEmpty(answers[q.id]) || (q.type === 'matrix' && q.rows.some((r) => !(answers[q.id] as Record<string, string> | undefined)?.[r])))
    );

  const next = () => {
    const m = page && missing(page.items);
    if (m) {
      setHint(`Bitte „${m.label}“ beantworten.`);
      document.getElementById(`q-${m.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    setStep(at + 1);
    setHint('');
    toTop();
  };
  const submit = () => {
    const m = page && missing(page.items);
    if (m) {
      setHint(`Bitte „${m.label}“ beantworten.`);
      return;
    }
    // Nur Antworten auf sichtbare Fragen senden
    const visible = Object.fromEntries(
      form.questions.filter((q) => !isLayout(q.type) && isVisible(q, answers, form.questions)).map((q) => [q.id, answers[q.id]])
    );
    onSubmit({ answers: visible, consent, name, website });
  };

  let n = 0;
  const numbers = new Map(form.questions.filter((q) => !isLayout(q.type)).map((q) => [q.id, ++n]));

  return (
    <Paper>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (last) submit();
          else next();
        }}
        noValidate
      >
        {preview && <p className="qf-flag">Vorschau – Antworten werden nicht gespeichert</p>}
        <h1>{form.title}</h1>
        {total > 1 && (
          <>
            <div className="qf-step">
              Seite {at + 1} von {total}
            </div>
            <div className="qf-progress" aria-hidden="true">
              <div style={{ width: `${((at + 1) / total) * 100}%` }} />
            </div>
          </>
        )}
        {at === 0 && form.intro && <RichView html={form.intro} className="qf-intro" />}
        {at === 0 && needName && (
          <div className="qf-q qf-plain">
            <label className="qf-q-label" htmlFor="qf-name">
              Ihr Name
            </label>
            <input id="qf-name" className="qf-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </div>
        )}
        {page?.page && (page.page.label || page.page.help) && (
          <div className="qf-section">
            {page.page.label && <h2>{page.page.label}</h2>}
            {page.page.help && <p className="qf-q-help">{page.page.help}</p>}
          </div>
        )}
        {page?.items.map((q) =>
          q.type === 'heading' ? (
            <div key={q.id} className="qf-section">
              {q.label && <h2>{q.label}</h2>}
              {q.help && <p className="qf-q-help">{q.help}</p>}
            </div>
          ) : (
            <fieldset key={q.id} id={`q-${q.id}`} className="qf-q">
              <legend className="qf-q-label">
                <span className="qf-no">{numbers.get(q.id)}</span>
                {q.label}
                {q.required && (
                  <span className="qf-req" title="Pflichtfrage">
                    {' '}
                    *
                  </span>
                )}
              </legend>
              {q.help && <p className="qf-q-help">{q.help}</p>}
              <QuestionInput q={q} value={answers[q.id]} onChange={(v) => set(q.id, v)} />
            </fieldset>
          )
        )}
        {last && (
          <>
            {/* Honigtopf für Bots, für Menschen unsichtbar */}
            <input
              className="sr"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              name="website"
            />
            {form.consentText && (
              <label className="qf-choice qf-consent">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>{form.consentText}</span>
              </label>
            )}
          </>
        )}
        {(hint || msgOf(error)) && (
          <p className="qf-error" role="alert">
            {hint || msgOf(error)}
          </p>
        )}
        <div className="qf-nav">
          {at > 0 ? (
            <button
              type="button"
              className="qf-btn ghost"
              onClick={() => {
                setStep(at - 1);
                setHint('');
                toTop();
              }}
            >
              Zurück
            </button>
          ) : (
            <span />
          )}
          {last ? (
            <button type="submit" className="qf-btn" disabled={busy || (!!form.consentText && !consent)}>
              {busy ? 'Wird gesendet …' : 'Absenden'}
            </button>
          ) : (
            <button type="submit" className="qf-btn">
              Weiter
            </button>
          )}
        </div>
        <p className="qf-small">* Pflichtfrage</p>
      </form>
    </Paper>
  );
}

/** Eingabe je Fragetyp */
export function QuestionInput({ q, value, onChange }: { q: Question; value: unknown; onChange: (v: unknown) => void }) {
  const id = `in-${q.id}`;
  switch (q.type) {
    case 'text':
    case 'email':
    case 'date':
      return (
        <input
          id={id}
          className="qf-input"
          type={q.type === 'text' ? 'text' : q.type}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          aria-label={q.label}
        />
      );
    case 'number':
      return (
        <input
          id={id}
          className="qf-input qf-short"
          type="number"
          inputMode="decimal"
          min={q.min ?? undefined}
          max={q.max ?? undefined}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          aria-label={q.label}
        />
      );
    case 'textarea':
      return (
        <textarea
          id={id}
          className="qf-input"
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          aria-label={q.label}
        />
      );
    case 'yesno':
      return (
        <div className="qf-scale">
          {[true, false].map((b) => (
            <button
              key={String(b)}
              type="button"
              className={value === b ? 'on' : ''}
              aria-pressed={value === b}
              onClick={() => onChange(b)}
            >
              {b ? 'Ja' : 'Nein'}
            </button>
          ))}
        </div>
      );
    case 'single':
      return <SingleChoice q={q} value={value as string | undefined} onChange={onChange} />;
    case 'dropdown':
      return (
        <select
          id={id}
          className="qf-input"
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          aria-label={q.label}
        >
          <option value="">Bitte wählen</option>
          {q.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    case 'multi':
      return <MultiChoice q={q} value={(value as string[]) ?? []} onChange={onChange} />;
    case 'scale':
    case 'nps': {
      const [lo, hi] = scaleRange(q);
      return (
        <div className={`qf-scalebox${q.type === 'nps' ? ' qf-nps' : ''}`}>
          <div className="qf-scale" role="radiogroup" aria-label={q.label}>
            {Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={value === n}
                className={value === n ? 'on' : ''}
                onClick={() => onChange(n)}
              >
                {n}
              </button>
            ))}
          </div>
          {(q.minLabel || q.maxLabel) && (
            <div className="qf-scale-labels">
              <span>{q.minLabel}</span>
              <span>{q.maxLabel}</span>
            </div>
          )}
        </div>
      );
    }
    case 'matrix': {
      const m = (value as Record<string, string>) ?? {};
      return (
        <div className="qf-matrix-wrap">
          <table className="qf-matrix">
            <thead>
              <tr>
                <th />
                {q.options.map((o) => (
                  <th key={o} scope="col">
                    {o}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.rows.map((r) => (
                <tr key={r}>
                  <th scope="row">{r}</th>
                  {q.options.map((o) => (
                    <td key={o}>
                      <label className="qf-cell">
                        <input
                          type="radio"
                          name={`${q.id}-${r}`}
                          checked={m[r] === o}
                          onChange={() => onChange({ ...m, [r]: o })}
                          aria-label={`${r}: ${o}`}
                        />
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'ranking':
      return <Ranking q={q} value={value as string[] | undefined} onChange={onChange} />;
    default:
      return null;
  }
}

function SingleChoice({ q, value, onChange }: { q: Question; value: string | undefined; onChange: (v: unknown) => void }) {
  const isOther = value !== undefined && value !== null && !q.options.includes(value);
  const [otherOn, setOtherOn] = useState(isOther);
  const [other, setOther] = useState(isOther ? value! : '');
  return (
    <div role="radiogroup" aria-label={q.label}>
      {q.options.map((o) => (
        <label key={o} className="qf-choice">
          <input
            type="radio"
            name={q.id}
            checked={!otherOn && value === o}
            onChange={() => {
              setOtherOn(false);
              onChange(o);
            }}
          />
          <span>{o}</span>
        </label>
      ))}
      {q.allowOther && (
        <label className="qf-choice qf-other">
          <input
            type="radio"
            name={q.id}
            checked={otherOn}
            onChange={() => {
              setOtherOn(true);
              onChange(other);
            }}
          />
          <span>Sonstiges:</span>
          <input
            className="qf-input"
            value={other}
            placeholder="bitte angeben"
            onFocus={() => {
              setOtherOn(true);
              onChange(other);
            }}
            onChange={(e) => {
              setOther(e.target.value);
              setOtherOn(true);
              onChange(e.target.value);
            }}
          />
        </label>
      )}
    </div>
  );
}

function MultiChoice({ q, value, onChange }: { q: Question; value: string[]; onChange: (v: unknown) => void }) {
  const chosen = value.filter((x) => q.options.includes(x));
  const prevOther = value.find((x) => !q.options.includes(x));
  const [otherOn, setOtherOn] = useState(prevOther !== undefined);
  const [other, setOther] = useState(prevOther ?? '');
  const emit = (c: string[], on: boolean, text: string) => onChange(on && text.trim() ? [...c, text] : c);
  return (
    <div>
      {q.options.map((o) => (
        <label key={o} className="qf-choice">
          <input
            type="checkbox"
            checked={chosen.includes(o)}
            onChange={(e) => emit(e.target.checked ? [...chosen, o] : chosen.filter((x) => x !== o), otherOn, other)}
          />
          <span>{o}</span>
        </label>
      ))}
      {q.allowOther && (
        <label className="qf-choice qf-other">
          <input
            type="checkbox"
            checked={otherOn}
            onChange={(e) => {
              setOtherOn(e.target.checked);
              emit(chosen, e.target.checked, other);
            }}
          />
          <span>Sonstiges:</span>
          <input
            className="qf-input"
            value={other}
            placeholder="bitte angeben"
            onChange={(e) => {
              setOther(e.target.value);
              setOtherOn(true);
              emit(chosen, true, e.target.value);
            }}
          />
        </label>
      )}
    </div>
  );
}

function Ranking({ q, value, onChange }: { q: Question; value: string[] | undefined; onChange: (v: unknown) => void }) {
  const order = value && value.length === q.options.length ? value : q.options;
  // Die gezeigte Reihenfolge gilt als Antwort, auch wenn nichts verschoben wird
  useEffect(() => {
    if (!value || value.length !== q.options.length) onChange([...q.options]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (i: number, d: number) => {
    const o = [...order];
    const [x] = o.splice(i, 1);
    o.splice(i + d, 0, x);
    onChange(o);
  };
  return (
    <ol className="qf-rank">
      {order.map((o, i) => (
        <li key={o}>
          <b>{i + 1}.</b>
          <span className="grow">{o}</span>
          <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`${o} nach oben`}>
            ↑
          </button>
          <button type="button" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`${o} nach unten`}>
            ↓
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Druck-/PDF-Ansicht als Vollbild-Ebene. Leer (zum Ausfüllen auf Papier) oder mit einer Antwort. */
export function PrintSheet({
  form,
  response,
  onClose
}: {
  form: FillableForm;
  response?: { respondent: string; createdAt: string; answers: Record<string, Answer> };
  onClose: () => void;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    const title = document.title;
    document.title = response ? `${form.title} – ${response.respondent}` : form.title;
    return () => {
      window.removeEventListener('keydown', k);
      document.title = title;
    };
  }, [form.title, response, onClose]);
  let n = 0;
  const byId = new Map(form.questions.map((q) => [q.id, q]));
  return createPortal(
    <div className="qf-print-root">
      <div className="qf-toolbar no-print">
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          Drucken / als PDF speichern
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Schließen
        </button>
      </div>
      <div className="qf-paper qf-sheet">
        <img className="qf-head" src={`${BRAND}/kopf.png`} alt="VOGELE – 25 Jahre" />
        <table className="qf-frame">
          <thead>
            <tr>
              <td>
                <div className="qf-head-space" />
              </td>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <div className="qf-body">
                  <h1>{form.title}</h1>
                  {response ? (
                    <p className="qf-meta">
                      Antwort von <b>{response.respondent}</b> ·{' '}
                      {new Date(response.createdAt).toLocaleString('de-DE', { dateStyle: 'long', timeStyle: 'short' })}
                    </p>
                  ) : (
                    <p className="qf-meta">
                      Name: <span className="qf-line-inline" /> Datum: <span className="qf-line-inline short" />
                    </p>
                  )}
                  {!response && form.intro && <RichView html={form.intro} className="qf-intro" />}
                  {form.questions.map((q) => {
                    if (isLayout(q.type))
                      return q.label || q.help ? (
                        <div key={q.id} className="qf-section">
                          {q.label && <h2>{q.label}</h2>}
                          {q.help && <p className="qf-q-help">{q.help}</p>}
                        </div>
                      ) : null;
                    const num = ++n;
                    const a = response?.answers[q.id];
                    if (response && (a === undefined || a === null) && !isVisible(q, response.answers, form.questions)) return null;
                    const cond = !response && q.showIf ? byId.get(q.showIf.questionId) : undefined;
                    return (
                      <div key={q.id} className="qf-q">
                        <div className="qf-q-label">
                          <span className="qf-no">{num}</span>
                          {q.label}
                          {q.required && <span className="qf-req"> *</span>}
                        </div>
                        {cond && (
                          <p className="qf-q-help">
                            Nur beantworten, wenn bei „{cond.label}“ {q.showIf!.anyOf.map((x) => `„${x}“`).join(' oder ')} gewählt wurde.
                          </p>
                        )}
                        {q.help && <p className="qf-q-help">{q.help}</p>}
                        {response ? <AnswerOut q={q} a={a} /> : <BlankAnswer q={q} />}
                      </div>
                    );
                  })}
                  {!response && form.consentText && (
                    <div className="qf-choice qf-consent">
                      <span className="qf-box" />
                      <span>{form.consentText}</span>
                    </div>
                  )}
                </div>
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td>
                <div className="qf-foot-space" />
              </td>
            </tr>
          </tfoot>
        </table>
        <img className="qf-foot" src={`${BRAND}/fuss.png`} alt="VOGELE GmbH · Theodor-Heuss-Straße 22 · 89340 Leipheim · vogele.io" />
      </div>
    </div>,
    document.body
  );
}

/** Leere Antwortfelder zum Ausfüllen auf Papier */
function BlankAnswer({ q }: { q: Question }) {
  const box = (label: string, round = false) => (
    <div key={label} className="qf-choice">
      <span className={round ? 'qf-box round' : 'qf-box'} />
      <span>{label}</span>
    </div>
  );
  switch (q.type) {
    case 'textarea':
      return <div className="qf-lines" style={{ height: 4 * 30 }} />;
    case 'text':
    case 'email':
    case 'number':
    case 'date':
      return <div className="qf-lines" style={{ height: 30 }} />;
    case 'yesno':
      return (
        <div className="qf-inline">
          {box('Ja', true)}
          {box('Nein', true)}
        </div>
      );
    case 'single':
    case 'dropdown':
      return (
        <div>
          {q.options.map((o) => box(o, true))}
          {q.allowOther && box('Sonstiges: ______________________', true)}
        </div>
      );
    case 'multi':
      return (
        <div>
          {q.options.map((o) => box(o))}
          {q.allowOther && box('Sonstiges: ______________________')}
        </div>
      );
    case 'ranking':
      return (
        <div>
          <p className="qf-q-help">Bitte die Reihenfolge eintragen (1, 2, 3 …).</p>
          {q.options.map((o) => (
            <div key={o} className="qf-choice">
              <span className="qf-box wide" />
              <span>{o}</span>
            </div>
          ))}
        </div>
      );
    case 'scale':
    case 'nps': {
      const [lo, hi] = scaleRange(q);
      return (
        <div className="qf-scalebox">
          <div className="qf-scale">
            {Array.from({ length: hi - lo + 1 }, (_, i) => (
              <button key={i} type="button" tabIndex={-1}>
                {lo + i}
              </button>
            ))}
          </div>
          {(q.minLabel || q.maxLabel) && (
            <div className="qf-scale-labels">
              <span>{q.minLabel}</span>
              <span>{q.maxLabel}</span>
            </div>
          )}
        </div>
      );
    }
    case 'matrix':
      return (
        <table className="qf-matrix">
          <thead>
            <tr>
              <th />
              {q.options.map((o) => (
                <th key={o}>{o}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {q.rows.map((r) => (
              <tr key={r}>
                <th scope="row">{r}</th>
                {q.options.map((o) => (
                  <td key={o}>
                    <span className="qf-box round" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    default:
      return null;
  }
}

/** Gegebene Antwort, lesbar gesetzt */
function AnswerOut({ q, a }: { q: Question; a: Answer | undefined }) {
  if (a === null || a === undefined || a === '') return <p className="qf-answer muted">– keine Angabe –</p>;
  if (q.type === 'matrix' && typeof a === 'object' && !Array.isArray(a)) {
    return (
      <table className="qf-matrix">
        <tbody>
          {q.rows.map((r) => (
            <tr key={r}>
              <th scope="row">{r}</th>
              <td style={{ textAlign: 'left' }}>
                <b>{(a as Record<string, string>)[r] ?? '–'}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (q.type === 'ranking' && Array.isArray(a))
    return (
      <ol className="qf-answer">
        {a.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ol>
    );
  if (q.type === 'multi' && Array.isArray(a))
    return (
      <ul className="qf-answer">
        {a.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    );
  if ((q.type === 'scale' || q.type === 'nps') && typeof a === 'number') {
    const [, hi] = scaleRange(q);
    return (
      <p className="qf-answer">
        <b>{a}</b> von {hi}
      </p>
    );
  }
  if (q.type === 'date' && typeof a === 'string')
    return <p className="qf-answer">{new Date(`${a}T12:00:00`).toLocaleDateString('de-DE', { dateStyle: 'long' })}</p>;
  return (
    <p className="qf-answer" style={{ whiteSpace: 'pre-wrap' }}>
      {answerText(a)}
    </p>
  );
}
