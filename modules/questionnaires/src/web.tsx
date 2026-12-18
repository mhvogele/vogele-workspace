/** Fragebögen – Oberfläche (Baukasten, Teilen, Auswertung, öffentliche Seite) */
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { defineWebModule, type ApiClient, type ModuleViewProps, type PublicViewProps } from '@vw/sdk/web';
import { allows, newId } from '@vw/sdk/shared';
import {
  useDialog,
  ConflictHint,
  usePresence,
  PresenceBar,
  HistoryPanel,
  Badge,
  Button,
  Card,
  Check,
  CopyField,
  Empty,
  ErrorNote,
  Field,
  Input,
  Modal,
  RichText,
  RichView,
  Select,
  Spinner,
  Tabs,
  TextArea,
  fmtDate,
  useAction,
  useLoad,
  clickable
} from '@vw/ui';
import {
  type Answer,
  type Condition,
  conditionChoices,
  hasOptions,
  isLayout,
  newQuestion,
  QUESTION_TYPES,
  questionCount,
  type Question,
  type QuestionType
} from './schema';
import { FillForm, type FillableForm, Paper, PrintSheet, QuestionInput, type Submission, ThanksPaper } from './fill';

interface Form {
  id: string;
  title: string;
  intro: string;
  thanks: string;
  questions: Question[];
  consentText: string;
  askName: boolean;
  retentionDays: number;
  status: 'draft' | 'open' | 'closed';
  updatedAt: string;
  link?: string | null;
  hasPassword?: boolean;
  expiresAt?: string | null;
  responses?: number;
}
const STATUS: Record<Form['status'], [string, 'neutral' | 'ok' | 'off']> = {
  draft: ['Entwurf', 'neutral'],
  open: ['offen', 'ok'],
  closed: ['geschlossen', 'off']
};
const DEFAULT_CONSENT =
  'Ich bin damit einverstanden, dass meine Angaben zur Bearbeitung dieses Projekts von der VOGELE GmbH gespeichert werden. Die Daten werden nach Ablauf der Frist automatisch gelöscht.';

function QuestionnairesView(props: ModuleViewProps) {
  const { api, level, subpath, navigate } = props;
  const forms = useLoad(() => api.get<Form[]>('/forms'));
  const manage = level === 'manage';
  const [creating, setCreating] = useState(false);
  const create = useAction(async (draft?: Partial<Form>) => {
    const f = await api.post<Form>('/forms', { title: 'Neuer Fragebogen', consentText: DEFAULT_CONSENT, ...draft });
    await forms.reload();
    setCreating(false);
    navigate(f.id);
  });
  const current = forms.data?.find((f) => f.id === subpath.split('/')[0]);
  if (forms.loading && !forms.data) return <Spinner />;
  if (current) {
    return manage ? (
      <FormAdmin key={current.id} form={current} {...props} onChange={forms.reload} />
    ) : (
      <AnswerInWorkspace form={current} api={api} canAnswer={allows(level, 'comment')} onBack={() => navigate('')} />
    );
  }
  return (
    <div className="stack">
      {manage && (
        <div className="row">
          <Button variant="primary" onClick={() => setCreating(true)}>
            Neuer Fragebogen
          </Button>
        </div>
      )}
      {!forms.data?.length ? (
        <Empty title="Noch keine Fragebögen">
          {manage
            ? 'Legen Sie einen an oder lassen Sie Claude einen Entwurf schreiben.'
            : 'Sobald VOGELE einen Fragebogen öffnet, erscheint er hier.'}
        </Empty>
      ) : (
        <div className="list">
          {forms.data.map((f) => (
            <div key={f.id} className="list-item is-link" {...clickable(() => navigate(f.id))}>
              <div className="grow">
                <b>{f.title}</b>
                <div className="small muted">
                  {questionCount(f.questions)} Fragen · geändert {fmtDate(f.updatedAt)}
                </div>
              </div>
              {manage && <span className="small muted">{f.responses} Antworten</span>}
              <Badge tone={STATUS[f.status][1]}>{STATUS[f.status][0]}</Badge>
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={forms.error || create.error} />
      {creating && (
        <CreateDialog
          api={api}
          aiEnabled={props.aiEnabled}
          onClose={() => setCreating(false)}
          onCreate={(d) => create.run(d)}
          busy={create.busy}
        />
      )}
    </div>
  );
}

interface Template {
  id: string;
  title: string;
  description: string;
  builtin: boolean;
  content: Partial<Form>;
}

function CreateDialog({
  api,
  aiEnabled,
  onClose,
  onCreate,
  busy
}: {
  api: ApiClient;
  aiEnabled: boolean;
  onClose: () => void;
  onCreate: (d?: Partial<Form>) => void;
  busy: boolean;
}) {
  const dialog = useDialog();
  const [briefing, setBriefing] = useState('');
  const templates = useLoad(() => api.get<Template[]>('/templates'));
  const draft = useAction(async () => {
    const d = await api.post<Partial<Form>>('/draft', { briefing });
    onCreate(d);
  });
  const remove = useAction(async (t: Template) => {
    if (!(await dialog.confirm(`Vorlage „${t.title}“ löschen? Bestehende Fragebögen bleiben erhalten.`, { danger: true }))) return;
    await api.del(`/templates/${t.id}`);
    await templates.reload();
  });
  return (
    <Modal title="Neuer Fragebogen" onClose={onClose} wide>
      <div className="qb-templates">
        <button type="button" className="qb-tpl" disabled={busy} onClick={() => onCreate()}>
          <b>Leer beginnen</b>
          <span className="small muted">Eigene Fragen zusammenstellen</span>
        </button>
        {(templates.data ?? []).map((t) => (
          <div key={t.id} className="qb-tpl-wrap">
            <button type="button" className="qb-tpl" disabled={busy} onClick={() => onCreate({ ...t.content })}>
              <b>{t.title}</b>
              <span className="small muted">{t.description || `${questionCount(t.content.questions ?? [])} Fragen`}</span>
              <span className="small">
                {t.builtin ? 'VOGELE-Vorlage' : 'Eigene Vorlage'} · {questionCount(t.content.questions ?? [])} Fragen
              </span>
            </button>
            {!t.builtin && (
              <button
                type="button"
                className="qb-tpl-del"
                aria-label={`Vorlage ${t.title} löschen`}
                title="Vorlage löschen"
                onClick={() => remove.run(t)}
              >
                ✕
              </button>
            )}
          </div>
        ))}
      </div>
      <ErrorNote error={templates.error || remove.error} />
      {aiEnabled && (
        <>
          <p className="label" style={{ marginTop: 16 }}>
            oder mit Claude
          </p>
          <Field label="Worum geht es?" hint="Claude schlägt Titel, Einleitung und Fragen vor. Sie können alles danach ändern.">
            <TextArea
              value={briefing}
              onChange={(e) => setBriefing(e.target.value)}
              placeholder="z. B. Briefing-Fragebogen für einen Website-Relaunch eines Maschinenbauers: Ziele, Zielgruppen, Inhalte, Wettbewerber, Budget, Zeitplan"
            />
          </Field>
          <ErrorNote error={draft.error} />
          <div>
            <Button busy={draft.busy} disabled={briefing.trim().length < 10} onClick={() => draft.run()}>
              Entwurf erstellen
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}

function FormAdmin({
  form,
  api,
  navigate,
  toast,
  onChange,
  presence
}: ModuleViewProps & { form: Form; onChange: () => void | Promise<void> }) {
  const [round, setRound] = useState(0);
  const [tab, setTab] = useState<'fragen' | 'teilen' | 'antworten'>('fragen');
  return (
    <div className="stack">
      <div className="row-between">
        <div className="row">
          <Button variant="ghost" onClick={() => navigate('')}>
            ← Alle Fragebögen
          </Button>
          <h2 style={{ margin: 0 }}>{form.title}</h2>
          <Badge tone={STATUS[form.status][1]}>{STATUS[form.status][0]}</Badge>
        </div>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'fragen', label: 'Fragen' },
          { id: 'teilen', label: 'Teilen' },
          { id: 'antworten', label: `Antworten (${form.responses ?? 0})` }
        ]}
      />
      {tab === 'fragen' && (
        <Builder
          key={round}
          form={form}
          api={api}
          presence={presence}
          toast={toast}
          onSaved={onChange}
          onReset={async () => {
            await onChange();
            setRound((x) => x + 1);
          }}
          onDeleted={() => {
            navigate('');
            void onChange();
          }}
        />
      )}
      {tab === 'teilen' && <Share form={form} api={api} onChange={onChange} />}
      {tab === 'antworten' && <Responses form={form} api={api} />}
    </div>
  );
}

/** Elemente der Leiste, gruppiert, mit kleinem Symbol */
const ADD_GROUPS: [string, QuestionType[]][] = [
  ['Gliederung', ['page', 'heading']],
  ['Text', ['text', 'textarea', 'number', 'email', 'date']],
  ['Auswahl', ['yesno', 'single', 'dropdown', 'multi', 'ranking']],
  ['Bewertung', ['scale', 'nps', 'matrix']]
];
const ICONS: Record<QuestionType, string> = {
  page: '▭',
  heading: 'H',
  text: 'Aa',
  textarea: '¶',
  number: '#',
  email: '@',
  date: '31',
  yesno: 'J/N',
  single: '◉',
  dropdown: '▾',
  multi: '☑',
  ranking: '↕',
  scale: '1–5',
  nps: '0–10',
  matrix: '▦'
};
const lines = (s: string) => s.split('\n');
const tidy = (xs: string[]) => xs.map((o) => o.trim()).filter(Boolean);
type Drag = { kind: 'new'; type: QuestionType } | { kind: 'move'; id: string };
type SideTab = 'elemente' | 'element' | 'fragebogen';

/**
 * Baukasten im Stil von Elementor: in der Mitte das Blatt, wie es der Kunde sieht,
 * rechts die Leiste mit Elementen (ziehen oder anklicken), Einstellungen des gewählten
 * Elements und des Fragebogens. Elemente lassen sich auf dem Blatt verschieben.
 */
function Builder({
  form,
  api,
  presence,
  toast,
  onSaved,
  onReset,
  onDeleted
}: {
  form: Form;
  api: ApiClient;
  presence: ModuleViewProps['presence'];
  toast: (m: string) => void;
  onSaved: () => void | Promise<void>;
  onReset: () => Promise<void>;
  onDeleted: () => void;
}) {
  const dialog = useDialog();
  const pick = (x: Form) => ({
    title: x.title,
    intro: x.intro,
    thanks: x.thanks,
    questions: x.questions,
    consentText: x.consentText,
    askName: x.askName,
    retentionDays: x.retentionDays
  });
  const [f, setF] = useState(pick(form));
  const [history, setHistory] = useState(false);
  const [preview, setPreview] = useState(false);
  const [print, setPrint] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [side, setSide] = useState<SideTab>('elemente');
  const [drop, setDrop] = useState<number | null>(null);
  const drag = useRef<Drag | null>(null);
  const dirtyQ = JSON.stringify(f) !== JSON.stringify(pick(form));
  const viewers = usePresence(presence, `form:${form.id}`, dirtyQ);
  const qs = f.questions;
  const selIdx = qs.findIndex((q) => q.id === sel);
  const selected = selIdx >= 0 ? qs[selIdx] : null;

  const setQ = (id: string, patch: Partial<Question>) =>
    setF((cur) => ({ ...cur, questions: cur.questions.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const insert = (type: QuestionType, at: number) => {
    const q = newQuestion(newId().slice(0, 12), type);
    setF((cur) => {
      const list = [...cur.questions];
      list.splice(at, 0, q);
      return { ...cur, questions: list };
    });
    setSel(q.id);
    setSide('element');
    setTimeout(() => document.getElementById(`qb-${q.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  };
  const moveTo = (id: string, at: number) =>
    setF((cur) => {
      const from = cur.questions.findIndex((q) => q.id === id);
      if (from < 0) return cur;
      const list = [...cur.questions];
      const [q] = list.splice(from, 1);
      list.splice(at > from ? at - 1 : at, 0, q);
      return { ...cur, questions: list };
    });
  const step = (id: string, d: number) => {
    const i = qs.findIndex((q) => q.id === id);
    const to = i + d;
    if (to < 0 || to >= qs.length) return;
    moveTo(id, d > 0 ? to + 1 : to);
  };
  const duplicate = (id: string) => {
    const i = qs.findIndex((q) => q.id === id);
    const copy = { ...qs[i], id: newId().slice(0, 12), label: qs[i].label ? `${qs[i].label} (Kopie)` : '' };
    setF((cur) => {
      const list = [...cur.questions];
      list.splice(i + 1, 0, copy);
      return { ...cur, questions: list };
    });
    setSel(copy.id);
  };
  const remove = (id: string) => {
    // Bedingungen, die auf das entfernte Element zeigen, mit entfernen
    setF((cur) => ({
      ...cur,
      questions: cur.questions.filter((q) => q.id !== id).map((q) => (q.showIf?.questionId === id ? { ...q, showIf: null } : q))
    }));
    if (sel === id) {
      setSel(null);
      setSide('elemente');
    }
  };
  const changeType = (q: Question, type: QuestionType) => {
    const fresh = newQuestion(q.id, type);
    setQ(q.id, {
      type,
      options: q.options.length ? q.options : fresh.options,
      rows: q.rows.length ? q.rows : fresh.rows,
      min: fresh.min,
      max: fresh.max,
      minLabel: q.minLabel || fresh.minLabel,
      maxLabel: q.maxLabel || fresh.maxLabel
    });
  };

  // Ziehen und Ablegen
  const onDragOverEl = (e: DragEvent<HTMLDivElement>, i: number) => {
    if (!drag.current) return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setDrop(e.clientY > r.top + r.height / 2 ? i + 1 : i);
  };
  const onDropAt = (e: DragEvent) => {
    e.preventDefault();
    const d = drag.current;
    const at = drop ?? qs.length;
    drag.current = null;
    setDrop(null);
    if (!d) return;
    if (d.kind === 'new') insert(d.type, at);
    else moveTo(d.id, at);
  };
  const endDrag = () => {
    drag.current = null;
    setDrop(null);
  };

  const clean = () => ({ ...f, questions: f.questions.map((q) => ({ ...q, options: tidy(q.options), rows: tidy(q.rows) })) });
  const save = useAction(async () => {
    await api.put(`/forms/${form.id}`, { ...clean(), baseUpdatedAt: form.updatedAt });
    toast('Gespeichert');
    onSaved();
  });
  const del = useAction(async () => {
    if (!(await dialog.confirm('Fragebogen mit allen Antworten löschen?', { danger: true }))) return;
    await api.del(`/forms/${form.id}`);
    onDeleted();
  });
  const asTemplate = useAction(async () => {
    const title = await dialog.prompt('Name der Vorlage', { initial: f.title, ok: 'Als Vorlage speichern' });
    if (!title) return;
    if (dirtyQ) await api.put(`/forms/${form.id}`, { ...clean(), baseUpdatedAt: form.updatedAt });
    await api.post(`/forms/${form.id}/as-template`, { title });
    toast('Als Vorlage gespeichert – sie steht bei „Neuer Fragebogen“ zur Auswahl');
    if (dirtyQ) onSaved();
  });
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        void save.run();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [save]);

  let num = 0;
  const Line = ({ at }: { at: number }) => (drop === at ? <div className="qb-drop" aria-hidden="true" /> : null);

  return (
    <div className="qb full-bleed">
      <div className="qb-top">
        <div className="row">
          <Button variant="primary" busy={save.busy} onClick={() => save.run()}>
            Speichern
          </Button>
          {dirtyQ ? <span className="small muted">Ungespeicherte Änderungen</span> : <span className="small muted">Alles gespeichert</span>}
          <PresenceBar viewers={viewers} />
        </div>
        <div className="row">
          <Button variant="ghost" onClick={() => setPreview(true)}>
            Vorschau
          </Button>
          <Button variant="ghost" onClick={() => setPrint(true)}>
            Drucken / PDF
          </Button>
          <Button variant="ghost" onClick={() => setHistory(true)}>
            Verlauf
          </Button>
        </div>
      </div>
      <ErrorNote error={save.error || del.error || asTemplate.error} />
      <ConflictHint error={save.error} onReload={onReset} />

      <div className="qb-layout">
        {/* Blatt */}
        <div
          className="qb-canvas"
          onDragOver={(e) => {
            if (drag.current) {
              e.preventDefault();
              if (e.target === e.currentTarget) setDrop(qs.length);
            }
          }}
          onDrop={onDropAt}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSel(null);
              setSide('elemente');
            }
          }}
        >
          <div className="qf-paper qb-paper">
            <img className="qf-head" src="/api/public/m/questionnaires/brand/kopf.png" alt="" />
            <div
              className="qf-body"
              onDragOver={(e) => {
                if (drag.current && e.target === e.currentTarget) {
                  e.preventDefault();
                  setDrop(qs.length);
                }
              }}
            >
              <div
                className={`qb-el qb-meta${side === 'fragebogen' && !sel ? ' on' : ''}`}
                {...clickable(() => {
                  setSel(null);
                  setSide('fragebogen');
                })}
              >
                <h1>{f.title || 'Ohne Titel'}</h1>
                {f.intro ? <RichView html={f.intro} className="qf-intro" /> : <p className="qf-q-help">Einleitung hinzufügen …</p>}
              </div>
              {qs.length === 0 && drop === null && (
                <div className="qb-empty">Elemente aus der Leiste rechts hierher ziehen oder anklicken.</div>
              )}
              {qs.map((q, i) => {
                const n = isLayout(q.type) ? null : ++num;
                const cond = q.showIf ? qs.find((x) => x.id === q.showIf!.questionId) : null;
                return (
                  <div key={q.id}>
                    <Line at={i} />
                    <div
                      id={`qb-${q.id}`}
                      className={`qb-el${sel === q.id ? ' on' : ''}${q.type === 'page' ? ' qb-el-page' : ''}`}
                      draggable
                      onDragStart={(e) => {
                        drag.current = { kind: 'move', id: q.id };
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', q.id);
                      }}
                      onDragEnd={endDrag}
                      onDragOver={(e) => onDragOverEl(e, i)}
                      onDrop={onDropAt}
                      {...clickable(() => {
                        setSel(q.id);
                        setSide('element');
                      })}
                    >
                      <div className="qb-el-bar" onClick={(e) => e.stopPropagation()}>
                        <span className="qb-grip" title="Ziehen zum Verschieben">
                          ⠿ {QUESTION_TYPES[q.type]}
                        </span>
                        <button type="button" aria-label="nach oben" disabled={i === 0} onClick={() => step(q.id, -1)}>
                          ↑
                        </button>
                        <button type="button" aria-label="nach unten" disabled={i === qs.length - 1} onClick={() => step(q.id, 1)}>
                          ↓
                        </button>
                        <button type="button" aria-label="Duplizieren" title="Duplizieren" onClick={() => duplicate(q.id)}>
                          ⧉
                        </button>
                        <button type="button" aria-label="Entfernen" title="Entfernen" onClick={() => remove(q.id)}>
                          ✕
                        </button>
                      </div>
                      {cond && (
                        <div className="qb-cond-tag">
                          nur wenn „{cond.label}“ = {q.showIf!.anyOf.join(' oder ')}
                        </div>
                      )}
                      {q.type === 'page' ? (
                        <div className="qb-pagebreak">
                          <span>Neue Seite</span>
                          {q.label && <h2>{q.label}</h2>}
                          {q.help && <p className="qf-q-help">{q.help}</p>}
                        </div>
                      ) : q.type === 'heading' ? (
                        <div className="qf-section">
                          {q.label && <h2>{q.label}</h2>}
                          {q.help && <p className="qf-q-help">{q.help}</p>}
                        </div>
                      ) : (
                        <div className="qf-q">
                          <div className="qf-q-label">
                            <span className="qf-no">{n}</span>
                            {q.label || <span className="muted">Frage ohne Text</span>}
                            {q.required && <span className="qf-req"> *</span>}
                          </div>
                          {q.help && <p className="qf-q-help">{q.help}</p>}
                          <div className="qb-mock" inert>
                            <QuestionInput q={q} value={undefined} onChange={() => undefined} />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              <Line at={qs.length} />
              <div
                className="qb-end"
                onDragOver={(e) => {
                  if (drag.current) {
                    e.preventDefault();
                    setDrop(qs.length);
                  }
                }}
                onDrop={onDropAt}
              />
            </div>
            <img className="qf-foot" src="/api/public/m/questionnaires/brand/fuss.png" alt="" />
          </div>
        </div>

        {/* Leiste rechts */}
        <aside className="qb-side">
          <div className="qb-side-tabs" role="tablist">
            {(
              [
                ['elemente', 'Elemente'],
                ['element', 'Element'],
                ['fragebogen', 'Fragebogen']
              ] as [SideTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={side === id}
                className={side === id ? 'on' : ''}
                disabled={id === 'element' && !selected}
                onClick={() => setSide(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="qb-side-body">
            {side === 'elemente' && (
              <>
                <p className="small muted">
                  Auf das Blatt ziehen oder anklicken (wird {selected ? 'nach dem gewählten Element' : 'am Ende'} eingefügt).
                </p>
                {ADD_GROUPS.map(([g, types]) => (
                  <div key={g} className="qb-group">
                    <div className="label">{g}</div>
                    <div className="qb-tiles">
                      {types.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="qb-tile"
                          draggable
                          onDragStart={(e) => {
                            drag.current = { kind: 'new', type: t };
                            e.dataTransfer.effectAllowed = 'copy';
                            e.dataTransfer.setData('text/plain', t);
                          }}
                          onDragEnd={endDrag}
                          onClick={() => insert(t, selIdx >= 0 ? selIdx + 1 : qs.length)}
                        >
                          <span className="qb-ico" aria-hidden="true">
                            {ICONS[t]}
                          </span>
                          {QUESTION_TYPES[t]}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            )}
            {side === 'element' && selected && (
              <div className="stack">
                <Field label="Art">
                  <Select value={selected.type} onChange={(e) => changeType(selected, e.target.value as QuestionType)}>
                    {(Object.keys(QUESTION_TYPES) as QuestionType[]).map((t) => (
                      <option key={t} value={t}>
                        {QUESTION_TYPES[t]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <QuestionEditor key={selected.id} q={selected} before={qs.slice(0, selIdx)} onChange={(x) => setQ(selected.id, x)} />
                <div className="row">
                  <Button variant="ghost" onClick={() => duplicate(selected.id)}>
                    Duplizieren
                  </Button>
                  <Button variant="ghost" onClick={() => remove(selected.id)}>
                    Entfernen
                  </Button>
                </div>
              </div>
            )}
            {side === 'fragebogen' && (
              <div className="stack">
                <Field label="Titel">
                  <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
                </Field>
                <div className="field">
                  <span className="label">Einleitung</span>
                  <RichText
                    value={f.intro}
                    onChange={(intro) => setF((cur) => ({ ...cur, intro }))}
                    label="Einleitung"
                    minHeight={110}
                    placeholder="Worum geht es, wie lange dauert es, was passiert mit den Antworten?"
                  />
                </div>
                <Field label="Dankeschön-Text">
                  <Input value={f.thanks} onChange={(e) => setF({ ...f, thanks: e.target.value })} />
                </Field>
                <Check checked={f.askName} onChange={(v) => setF({ ...f, askName: v })}>
                  Name der antwortenden Person abfragen
                </Check>
                <Field
                  label="Einwilligungstext"
                  hint="Muss vor dem Absenden bestätigt werden. Leer lassen, wenn keine personenbezogenen Daten abgefragt werden."
                >
                  <TextArea value={f.consentText} onChange={(e) => setF({ ...f, consentText: e.target.value })} />
                </Field>
                <Field label="Antworten automatisch löschen nach (Tagen)" hint="0 = nie. Empfehlung: so kurz wie für das Projekt nötig.">
                  <Input
                    type="number"
                    min={0}
                    max={3650}
                    value={f.retentionDays}
                    onChange={(e) => setF({ ...f, retentionDays: Number(e.target.value) })}
                    style={{ width: 140 }}
                  />
                </Field>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <Button busy={asTemplate.busy} onClick={() => asTemplate.run()}>
                    Als Vorlage speichern
                  </Button>
                  <Button variant="danger" busy={del.busy} onClick={() => del.run()}>
                    Fragebogen löschen
                  </Button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {history && (
        <HistoryPanel<{ title: string; questions: Question[] }>
          load={() => api.get(`/forms/${form.id}/history`)}
          loadOne={(rid) => api.get(`/forms/${form.id}/history/${rid}`)}
          preview={(d) => (
            <>
              <b>{d.title}</b>
              {'\n\n'}
              {d.questions
                .filter((q) => !isLayout(q.type))
                .map((q, i) => `${i + 1}. ${q.label}`)
                .join('\n')}
            </>
          )}
          canRestore
          onRestore={async (rid) => {
            await api.post(`/forms/${form.id}/restore/${rid}`, { baseUpdatedAt: form.updatedAt });
            toast('Fassung wiederhergestellt');
            await onReset();
          }}
          onClose={() => setHistory(false)}
        />
      )}
      {preview && <PreviewLayer form={clean()} askName={f.askName} onClose={() => setPreview(false)} />}
      {print && <PrintSheet form={clean()} onClose={() => setPrint(false)} />}
    </div>
  );
}

/** Interaktive Vorschau im Briefbogen (nichts wird gespeichert) */
function PreviewLayer({ form, askName, onClose }: { form: FillableForm; askName: boolean; onClose: () => void }) {
  const [round, setRound] = useState(0);
  const [done, setDone] = useState(false);
  return createPortal(
    <div className="qf-print-root">
      <div className="qf-toolbar no-print">
        <button
          type="button"
          className="btn"
          onClick={() => {
            setDone(false);
            setRound((r) => r + 1);
          }}
        >
          Neu beginnen
        </button>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Vorschau schließen
        </button>
      </div>
      {done ? (
        <ThanksPaper text={form.thanks || 'Vielen Dank!'} />
      ) : (
        <FillForm key={round} form={form} needName={askName} preview onSubmit={() => setDone(true)} />
      )}
    </div>,
    document.body
  );
}

/** Einstellungen einer Frage je nach Art */
function QuestionEditor({ q, before, onChange }: { q: Question; before: Question[]; onChange: (x: Partial<Question>) => void }) {
  const labelText = q.type === 'page' ? 'Seitentitel (optional)' : q.type === 'heading' ? 'Überschrift' : 'Frage';
  const numOrNull = (v: string) => (v.trim() === '' ? null : Math.round(Number(v)));
  return (
    <div className="stack">
      <Field label={labelText}>
        <Input value={q.label} onChange={(e) => onChange({ label: e.target.value })} />
      </Field>
      <Field label={isLayout(q.type) ? 'Text darunter (optional)' : 'Hinweis (optional)'}>
        <Input value={q.help} onChange={(e) => onChange({ help: e.target.value })} />
      </Field>
      {q.type === 'matrix' ? (
        <div className="stack">
          <Field label="Zeilen (Aussagen)" hint="Eine pro Zeile.">
            <TextArea
              value={q.rows.join('\n')}
              onChange={(e) => onChange({ rows: lines(e.target.value) })}
              onBlur={() => onChange({ rows: tidy(q.rows) })}
            />
          </Field>
          <Field label="Spalten (Antworten)" hint="Eine pro Zeile, z. B. eine Skala.">
            <TextArea
              value={q.options.join('\n')}
              onChange={(e) => onChange({ options: lines(e.target.value) })}
              onBlur={() => onChange({ options: tidy(q.options) })}
            />
          </Field>
        </div>
      ) : (
        hasOptions(q.type) && (
          <Field label={q.type === 'ranking' ? 'Punkte zum Sortieren' : 'Antwortmöglichkeiten'} hint="Eine pro Zeile.">
            <TextArea
              value={q.options.join('\n')}
              onChange={(e) => onChange({ options: lines(e.target.value) })}
              onBlur={() => onChange({ options: tidy(q.options) })}
            />
          </Field>
        )
      )}
      {(q.type === 'single' || q.type === 'multi') && (
        <Check checked={q.allowOther} onChange={(v) => onChange({ allowOther: v })}>
          „Sonstiges“ mit eigenem Text erlauben
        </Check>
      )}
      {q.type === 'scale' && (
        <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="von">
            <Select value={q.min ?? 1} onChange={(e) => onChange({ min: Number(e.target.value) })} style={{ width: 90 }}>
              {[0, 1].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </Select>
          </Field>
          <Field label="bis">
            <Select value={q.max ?? 5} onChange={(e) => onChange({ max: Number(e.target.value) })} style={{ width: 90 }}>
              {[3, 4, 5, 6, 7, 10].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </Select>
          </Field>
          <Field label="Beschriftung links">
            <Input value={q.minLabel} onChange={(e) => onChange({ minLabel: e.target.value })} placeholder="z. B. gar nicht" />
          </Field>
          <Field label="Beschriftung rechts">
            <Input value={q.maxLabel} onChange={(e) => onChange({ maxLabel: e.target.value })} placeholder="z. B. sehr" />
          </Field>
        </div>
      )}
      {q.type === 'nps' && (
        <div className="stack">
          <Field label="Beschriftung bei 0">
            <Input value={q.minLabel} onChange={(e) => onChange({ minLabel: e.target.value })} />
          </Field>
          <Field label="Beschriftung bei 10">
            <Input value={q.maxLabel} onChange={(e) => onChange({ maxLabel: e.target.value })} />
          </Field>
        </div>
      )}
      {q.type === 'number' && (
        <div className="row">
          <Field label="Mindestens (optional)">
            <Input
              type="number"
              value={q.min ?? ''}
              onChange={(e) => onChange({ min: numOrNull(e.target.value) })}
              style={{ width: 160 }}
            />
          </Field>
          <Field label="Höchstens (optional)">
            <Input
              type="number"
              value={q.max ?? ''}
              onChange={(e) => onChange({ max: numOrNull(e.target.value) })}
              style={{ width: 160 }}
            />
          </Field>
        </div>
      )}
      <div className="row" style={{ flexWrap: 'wrap', gap: 18 }}>
        {!isLayout(q.type) && (
          <Check checked={q.required} onChange={(v) => onChange({ required: v })}>
            Pflichtfrage
          </Check>
        )}
        {q.type !== 'heading' && <ConditionEditor q={q} before={before} onChange={(showIf) => onChange({ showIf })} />}
      </div>
    </div>
  );
}

/** „Nur zeigen, wenn …“ – bezieht sich auf eine frühere Frage mit festen Antworten */
function ConditionEditor({ q, before, onChange }: { q: Question; before: Question[]; onChange: (c: Condition | null) => void }) {
  const sources = before.filter((x) => conditionChoices(x).length > 0);
  if (!sources.length && !q.showIf) return null;
  const src = sources.find((x) => x.id === q.showIf?.questionId);
  const start = (s: Question) => onChange({ questionId: s.id, anyOf: [conditionChoices(s)[0]] });
  return (
    <div className="qb-cond">
      <Check checked={!!q.showIf} onChange={(v) => (v ? start(sources[sources.length - 1]) : onChange(null))}>
        {q.type === 'page' ? 'Seite nur zeigen, wenn …' : 'Nur zeigen, wenn …'}
      </Check>
      {q.showIf && (
        <div className="qb-cond-body">
          {!src && <p className="error">Die Frage für diese Bedingung steht nicht mehr davor. Bitte neu wählen.</p>}
          <Select
            value={src?.id ?? ''}
            onChange={(e) => {
              const s = sources.find((x) => x.id === e.target.value);
              if (s) start(s);
            }}
            aria-label="Frage für die Bedingung"
          >
            {!src && <option value="">Frage wählen</option>}
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label || '(ohne Text)'}
              </option>
            ))}
          </Select>
          {src && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
              <span className="small muted">eine dieser Antworten:</span>
              {conditionChoices(src).map((c) => {
                const on = q.showIf!.anyOf.includes(c);
                return (
                  <Check
                    key={c}
                    checked={on}
                    onChange={(v) => {
                      const anyOf = v ? [...q.showIf!.anyOf, c] : q.showIf!.anyOf.filter((x) => x !== c);
                      if (anyOf.length) onChange({ ...q.showIf!, anyOf });
                    }}
                  >
                    {c}
                  </Check>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Share({ form, api, onChange }: { form: Form; api: ApiClient; onChange: () => void }) {
  const [password, setPassword] = useState('');
  const [expires, setExpires] = useState(form.expiresAt?.slice(0, 10) ?? '');
  const share = useAction(async (body: Record<string, unknown>) => {
    await api.post(`/forms/${form.id}/share`, { status: form.status, ...body });
    setPassword('');
    onChange();
  });
  return (
    <div className="stack">
      <Card title="Status">
        <div className="row">
          <Button variant={form.status === 'open' ? 'primary' : 'default'} busy={share.busy} onClick={() => share.run({ status: 'open' })}>
            Öffnen
          </Button>
          <Button busy={share.busy} disabled={form.status !== 'open'} onClick={() => share.run({ status: 'closed' })}>
            Schließen
          </Button>
          <Button variant="ghost" busy={share.busy} disabled={form.status === 'draft'} onClick={() => share.run({ status: 'draft' })}>
            Zurück auf Entwurf
          </Button>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          Offene Fragebögen sehen auch Kundenzugänge mit Recht auf Fragebögen im Projekt.
        </p>
      </Card>
      {form.link && (
        <Card title="Öffentlicher Link">
          <div className="stack">
            <p className="small muted">Funktioniert ohne Anmeldung, auch für Personen ohne Kundenzugang.</p>
            <CopyField value={form.link} />
            <div className="row">
              <Button variant="ghost" onClick={() => share.run({ renewLink: true })}>
                Neuen Link erzeugen (alter wird ungültig)
              </Button>
            </div>
            <div className="grid">
              <Field label={form.hasPassword ? 'Passwort ist gesetzt – neues Passwort' : 'Passwort (optional)'}>
                <div className="copy">
                  <Input value={password} onChange={(e) => setPassword(e.target.value)} />
                  <Button disabled={password.length < 6} onClick={() => share.run({ password })}>
                    Setzen
                  </Button>
                </div>
              </Field>
              <Field label="Gültig bis (optional)">
                <div className="copy">
                  <Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
                  <Button onClick={() => share.run({ expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null })}>
                    Übernehmen
                  </Button>
                </div>
              </Field>
            </div>
            {form.hasPassword && (
              <div>
                <Button variant="ghost" onClick={() => share.run({ removePassword: true })}>
                  Passwort entfernen
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}
      <ErrorNote error={share.error} />
    </div>
  );
}

interface Summary {
  total: number;
  questions: {
    id: string;
    label: string;
    type: QuestionType;
    answered: number;
    counts?: Record<string, number>;
    average?: number | null;
    nps?: number;
    samples?: string[];
    matrix?: Record<string, Record<string, number>>;
    ranking?: { option: string; average: number | null }[];
  }[];
}
interface ResponseItem {
  id: string;
  respondent: string;
  via: string;
  createdAt: string;
  answers: Record<string, Answer>;
}

function Bar({ label, n, of }: { label: string; n: number; of: number }) {
  return (
    <div className="row" style={{ gap: 12 }}>
      <span style={{ width: 180 }} className="small">
        {label}
      </span>
      <div style={{ flex: 1, background: 'var(--surface2)', height: 10 }}>
        <div style={{ width: `${of ? (n / of) * 100 : 0}%`, background: 'var(--paper)', height: '100%' }} />
      </div>
      <span className="small" style={{ width: 30, textAlign: 'right' }}>
        {n}
      </span>
    </div>
  );
}

function Responses({ form, api }: { form: Form; api: ApiClient }) {
  const dialog = useDialog();
  const sum = useLoad(() => api.get<Summary>(`/forms/${form.id}/summary`), [form.id]);
  const list = useLoad(() => api.get<ResponseItem[]>(`/forms/${form.id}/responses`), [form.id]);
  const [print, setPrint] = useState<ResponseItem | null>(null);
  const del = useAction(async (id: string) => {
    if (!(await dialog.confirm('Antwort löschen?', { danger: true }))) return;
    await api.del(`/responses/${id}`);
    await Promise.all([sum.reload(), list.reload()]);
  });
  if (!sum.data) return sum.loading ? <Spinner /> : <ErrorNote error={sum.error} />;
  return (
    <div className="stack">
      <div className="row-between">
        <span>{sum.data.total} Antworten</span>
        <a className="btn" href={api.url(`/forms/${form.id}/export.csv`)}>
          Als CSV (Excel)
        </a>
      </div>
      {sum.data.questions.map((q) => (
        <Card key={q.id} title={q.label}>
          <p className="small muted">
            {QUESTION_TYPES[q.type]} · {q.answered} beantwortet
            {q.average != null && ` · Durchschnitt ${String(q.average).replace('.', ',')}`}
            {q.nps !== undefined && (
              <>
                {' '}
                ·{' '}
                <b>
                  NPS {q.nps > 0 ? '+' : ''}
                  {q.nps}
                </b>{' '}
                (Anteil 9–10 minus Anteil 0–6)
              </>
            )}
          </p>
          {q.counts && Object.entries(q.counts).map(([k, n]) => <Bar key={k} label={k} n={n} of={q.answered} />)}
          {q.matrix && (
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th />
                    {Object.keys(Object.values(q.matrix)[0] ?? {}).map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(q.matrix).map(([r, cols]) => (
                    <tr key={r}>
                      <td>{r}</td>
                      {Object.values(cols).map((n, i) => (
                        <td key={i}>{n}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {q.ranking && (
            <ol className="small">
              {q.ranking.map((x) => (
                <li key={x.option}>
                  {x.option} <span className="muted">· Ø Platz {x.average === null ? '–' : String(x.average).replace('.', ',')}</span>
                </li>
              ))}
            </ol>
          )}
          {q.samples &&
            (q.samples.length ? (
              <ul className="small">
                {q.samples.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            ) : (
              !q.counts && <p className="small muted">–</p>
            ))}
        </Card>
      ))}
      <Card title="Einzelne Antworten">
        <div className="list">
          {(list.data ?? []).map((r) => (
            <div key={r.id} className="list-item">
              <div className="grow">
                <b>{r.respondent}</b>{' '}
                <span className="small muted">
                  über {r.via} · {fmtDate(r.createdAt)}
                </span>
              </div>
              <Button variant="ghost" onClick={() => setPrint(r)}>
                Ansehen / PDF
              </Button>
              <Button variant="ghost" onClick={() => del.run(r.id)}>
                Löschen
              </Button>
            </div>
          ))}
        </div>
        <ErrorNote error={del.error} />
      </Card>
      {print && <PrintSheet form={form} response={print} onClose={() => setPrint(null)} />}
    </div>
  );
}

function AnswerInWorkspace({ form, api, canAnswer, onBack }: { form: Form; api: ApiClient; canAnswer: boolean; onBack: () => void }) {
  const [thanks, setThanks] = useState<string | null>(null);
  const [print, setPrint] = useState(false);
  const send = useAction(async (a: Submission) => {
    setThanks((await api.post<{ thanks: string }>(`/forms/${form.id}/answer`, { answers: a.answers, consent: a.consent })).thanks);
  });
  return (
    <div className="stack">
      <div className="row">
        <Button variant="ghost" onClick={onBack}>
          ← Alle Fragebögen
        </Button>
        <Button variant="ghost" onClick={() => setPrint(true)}>
          Drucken / PDF
        </Button>
      </div>
      {thanks ? (
        <ThanksPaper text={thanks} />
      ) : canAnswer ? (
        <FillForm form={form} needName={false} busy={send.busy} error={send.error} onSubmit={(a) => send.run(a)} />
      ) : (
        <>
          <p className="muted">Sie können diesen Fragebogen ansehen, aber nicht beantworten.</p>
          <Button onClick={() => setPrint(true)}>Fragebogen ansehen</Button>
        </>
      )}
      {print && <PrintSheet form={form} onClose={() => setPrint(false)} />}
    </div>
  );
}

/** Was der öffentliche Link liefert: ohne Passwort gleich den Fragebogen, sonst nur Titel und `needsPassword`. */
type PublicFormInfo = FillableForm & { needsPassword?: boolean; askName?: boolean };

/** Öffentliche Seite /o/questionnaires/f/:token (ohne Anmeldung, im Briefbogen) */
function PublicForm({ api, params }: PublicViewProps) {
  const token = params.token;
  const first = useLoad(() => api.get<PublicFormInfo>(`/f/${token}`), [token]);
  const [form, setForm] = useState<PublicFormInfo | null>(null);
  const [password, setPassword] = useState('');
  const [thanks, setThanks] = useState<string | null>(null);
  const open = useAction(async () => setForm(await api.post<PublicFormInfo>(`/f/${token}/open`, { password })));
  const send = useAction(async (a: Submission) => {
    setThanks(
      (
        await api.post<{ thanks: string }>(`/f/${token}`, {
          ...a,
          ...(password ? { password } : {}),
          ...(a.website ? {} : { website: undefined })
        })
      ).thanks
    );
  });
  if (first.loading) return <Spinner />;
  if (first.error)
    return (
      <Paper>
        <h1>Fragebogen</h1>
        <p className="qf-error">{first.error instanceof Error ? first.error.message : String(first.error)}</p>
      </Paper>
    );
  if (thanks) return <ThanksPaper text={thanks} />;
  const info = first.data!;
  const f = form ?? (info.needsPassword ? null : info);
  if (!f) {
    return (
      <Paper>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void open.run();
          }}
        >
          <h1>{info.title}</h1>
          <p>Dieser Fragebogen ist mit einem Passwort geschützt.</p>
          <div className="qf-q qf-plain">
            <label className="qf-q-label" htmlFor="qf-pw">
              Passwort
            </label>
            <input
              id="qf-pw"
              className="qf-input qf-short"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
          </div>
          {open.error ? <p className="qf-error">{open.error instanceof Error ? open.error.message : String(open.error)}</p> : null}
          <div className="qf-nav">
            <span />
            <button type="submit" className="qf-btn" disabled={open.busy}>
              Öffnen
            </button>
          </div>
        </form>
      </Paper>
    );
  }
  return <FillForm form={f} needName={!!f.askName} busy={send.busy} error={send.error} onSubmit={(a) => send.run(a)} />;
}

export default defineWebModule({
  id: 'questionnaires',
  name: 'Fragebögen',
  icon: 'form',
  View: QuestionnairesView,
  publicPages: [{ path: 'f/:token', View: PublicForm, bare: true }]
});
