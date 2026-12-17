/** Fragebögen – Oberfläche (Baukasten, Teilen, Auswertung, öffentliche Seite) */
import { useState } from 'react';
import { defineWebModule, type ApiClient, type ModuleViewProps, type PublicViewProps } from '@vw/sdk/web';
import { allows, newId } from '@vw/sdk/shared';
import { useDialog, ConflictHint, usePresence, PresenceBar, HistoryPanel, Badge, Button, Card, Check, CopyField, Empty, ErrorNote, Field, Input, Modal, Select, Spinner, Tabs, TextArea, fmtDate, useAction, useLoad } from '@vw/ui';
import { QUESTION_TYPES, type Question, type QuestionType } from './schema';

interface Form {
  id: string; title: string; intro: string; thanks: string; questions: Question[]; consentText: string; askName: boolean; retentionDays: number;
  status: 'draft' | 'open' | 'closed'; updatedAt: string; link?: string | null; hasPassword?: boolean; expiresAt?: string | null; responses?: number;
}
const STATUS: Record<Form['status'], [string, 'neutral' | 'ok' | 'off']> = { draft: ['Entwurf', 'neutral'], open: ['offen', 'ok'], closed: ['geschlossen', 'off'] };
const DEFAULT_CONSENT = 'Ich bin damit einverstanden, dass meine Angaben zur Bearbeitung dieses Projekts von der VOGELE GmbH gespeichert werden. Die Daten werden nach Ablauf der Frist automatisch gelöscht.';

function QuestionnairesView(props: ModuleViewProps) {
  const { api, level, subpath, navigate } = props;
  const forms = useLoad(() => api.get<Form[]>('/forms'));
  const manage = level === 'manage';
  const [creating, setCreating] = useState(false);
  const create = useAction(async (draft?: Partial<Form>) => {
    const f = await api.post<Form>('/forms', { title: 'Neuer Fragebogen', consentText: DEFAULT_CONSENT, ...draft });
    await forms.reload(); setCreating(false); navigate(f.id);
  });
  const current = forms.data?.find((f) => f.id === subpath.split('/')[0]);
  if (forms.loading && !forms.data) return <Spinner />;
  if (current) {
    return manage
      ? <FormAdmin key={current.id} form={current} {...props} onChange={forms.reload} />
      : <AnswerInWorkspace form={current} api={api} canAnswer={allows(level, 'comment')} onBack={() => navigate('')} />;
  }
  return (
    <div className="stack">
      {manage && <div className="row"><Button variant="primary" onClick={() => setCreating(true)}>Neuer Fragebogen</Button></div>}
      {!forms.data?.length ? <Empty title="Noch keine Fragebögen">{manage ? 'Legen Sie einen an oder lassen Sie Claude einen Entwurf schreiben.' : 'Sobald VOGELE einen Fragebogen öffnet, erscheint er hier.'}</Empty> : (
        <div className="list">
          {forms.data.map((f) => (
            <div key={f.id} className="list-item is-link" onClick={() => navigate(f.id)}>
              <div className="grow"><b>{f.title}</b><div className="small muted">{f.questions.filter((q) => q.type !== 'heading').length} Fragen · geändert {fmtDate(f.updatedAt)}</div></div>
              {manage && <span className="small muted">{f.responses} Antworten</span>}
              <Badge tone={STATUS[f.status][1]}>{STATUS[f.status][0]}</Badge>
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={forms.error || create.error} />
      {creating && <CreateDialog api={api} aiEnabled={props.aiEnabled} onClose={() => setCreating(false)} onCreate={(d) => create.run(d)} busy={create.busy} />}
    </div>
  );
}

function CreateDialog({ api, aiEnabled, onClose, onCreate, busy }: { api: ApiClient; aiEnabled: boolean; onClose: () => void; onCreate: (d?: Partial<Form>) => void; busy: boolean }) {
  const [briefing, setBriefing] = useState('');
  const draft = useAction(async () => { const d = await api.post<Partial<Form>>('/draft', { briefing }); onCreate(d); });
  return (
    <Modal title="Neuer Fragebogen" onClose={onClose}>
      <Button variant="primary" busy={busy} onClick={() => onCreate()}>Leer beginnen</Button>
      {aiEnabled && (
        <>
          <p className="label" style={{ marginTop: 8 }}>oder mit Claude</p>
          <Field label="Worum geht es?" hint="Claude schlägt Titel, Einleitung und Fragen vor. Sie können alles danach ändern.">
            <TextArea value={briefing} onChange={(e) => setBriefing(e.target.value)} placeholder="z. B. Briefing-Fragebogen für einen Website-Relaunch eines Maschinenbauers: Ziele, Zielgruppen, Inhalte, Wettbewerber, Budget, Zeitplan" />
          </Field>
          <ErrorNote error={draft.error} />
          <div><Button busy={draft.busy} disabled={briefing.trim().length < 10} onClick={() => draft.run()}>Entwurf erstellen</Button></div>
        </>
      )}
    </Modal>
  );
}

function FormAdmin({ form, api, navigate, toast, onChange, presence }: ModuleViewProps & { form: Form; onChange: () => void | Promise<void> }) {
  const [round, setRound] = useState(0);
  const [tab, setTab] = useState<'fragen' | 'teilen' | 'antworten'>('fragen');
  return (
    <div className="stack">
      <div className="row-between">
        <div className="row"><Button variant="ghost" onClick={() => navigate('')}>← Alle Fragebögen</Button><h2 style={{ margin: 0 }}>{form.title}</h2><Badge tone={STATUS[form.status][1]}>{STATUS[form.status][0]}</Badge></div>
      </div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'fragen', label: 'Fragen' }, { id: 'teilen', label: 'Teilen' }, { id: 'antworten', label: `Antworten (${form.responses ?? 0})` }]} />
      {tab === 'fragen' && <Builder key={round} form={form} api={api} presence={presence} toast={toast} onSaved={onChange} onReset={async () => { await onChange(); setRound((x) => x + 1); }} onDeleted={() => { navigate(''); void onChange(); }} />}
      {tab === 'teilen' && <Share form={form} api={api} onChange={onChange} />}
      {tab === 'antworten' && <Responses form={form} api={api} />}
    </div>
  );
}

function Builder({ form, api, presence, toast, onSaved, onReset, onDeleted }: { form: Form; api: ApiClient; presence: ModuleViewProps['presence']; toast: (m: string) => void; onSaved: () => void | Promise<void>; onReset: () => Promise<void>; onDeleted: () => void }) {
  const dialog = useDialog();
  const [f, setF] = useState({ title: form.title, intro: form.intro, thanks: form.thanks, questions: form.questions, consentText: form.consentText, askName: form.askName, retentionDays: form.retentionDays });
  const [history, setHistory] = useState(false);
  const dirtyQ = JSON.stringify(f) !== JSON.stringify({ title: form.title, intro: form.intro, thanks: form.thanks, questions: form.questions, consentText: form.consentText, askName: form.askName, retentionDays: form.retentionDays });
  const viewers = usePresence(presence, `form:${form.id}`, dirtyQ);
  const setQ = (i: number, q: Partial<Question>) => setF({ ...f, questions: f.questions.map((x, j) => (j === i ? { ...x, ...q } : x)) });
  const move = (i: number, d: number) => { const qs = [...f.questions]; const [q] = qs.splice(i, 1); qs.splice(i + d, 0, q); setF({ ...f, questions: qs }); };
  const add = (type: QuestionType) => setF({ ...f, questions: [...f.questions, { id: newId().slice(0, 12), type, label: type === 'heading' ? 'Abschnitt' : 'Neue Frage', help: '', required: false, options: type === 'single' || type === 'multi' ? ['Option 1', 'Option 2'] : [] }] });
  const save = useAction(async () => { await api.put(`/forms/${form.id}`, { ...f, baseUpdatedAt: form.updatedAt }); toast('Gespeichert'); onSaved(); });
  const del = useAction(async () => { if (!(await dialog.confirm('Fragebogen mit allen Antworten löschen?', { danger: true }))) return; await api.del(`/forms/${form.id}`); onDeleted(); });
  return (
    <div className="stack">
      <PresenceBar viewers={viewers} />
      <Card>
        <div className="stack">
          <Field label="Titel"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Einleitung"><TextArea value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} /></Field>
        </div>
      </Card>
      {f.questions.map((q, i) => (
        <Card key={q.id} title={<span className="label">{i + 1}. {QUESTION_TYPES[q.type]}</span>} actions={<>
          <Button variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="nach oben">↑</Button>
          <Button variant="ghost" disabled={i === f.questions.length - 1} onClick={() => move(i, 1)} aria-label="nach unten">↓</Button>
          <Button variant="ghost" onClick={() => setF({ ...f, questions: f.questions.filter((_, j) => j !== i) })}>Entfernen</Button>
        </>}>
          <div className="stack">
            <Field label={q.type === 'heading' ? 'Überschrift' : 'Frage'}><Input value={q.label} onChange={(e) => setQ(i, { label: e.target.value })} /></Field>
            <Field label="Hinweis (optional)"><Input value={q.help} onChange={(e) => setQ(i, { help: e.target.value })} /></Field>
            {(q.type === 'single' || q.type === 'multi') && (
              <Field label="Antwortmöglichkeiten" hint="Eine pro Zeile."><TextArea value={q.options.join('\n')} onChange={(e) => setQ(i, { options: e.target.value.split('\n') })} onBlur={() => setQ(i, { options: q.options.map((o) => o.trim()).filter(Boolean) })} /></Field>
            )}
            {q.type !== 'heading' && <Check checked={q.required} onChange={(v) => setQ(i, { required: v })}>Pflichtfrage</Check>}
          </div>
        </Card>
      ))}
      <div className="row">
        <span className="label">Hinzufügen:</span>
        {(Object.keys(QUESTION_TYPES) as QuestionType[]).map((t) => <Button key={t} variant="ghost" onClick={() => add(t)}>+ {QUESTION_TYPES[t]}</Button>)}
      </div>
      <Card title="Abschluss und Datenschutz">
        <div className="stack">
          <Field label="Dankeschön-Text"><Input value={f.thanks} onChange={(e) => setF({ ...f, thanks: e.target.value })} /></Field>
          <Check checked={f.askName} onChange={(v) => setF({ ...f, askName: v })}>Name der antwortenden Person abfragen</Check>
          <Field label="Einwilligungstext" hint="Muss vor dem Absenden bestätigt werden. Leer lassen, wenn keine personenbezogenen Daten abgefragt werden."><TextArea value={f.consentText} onChange={(e) => setF({ ...f, consentText: e.target.value })} /></Field>
          <Field label="Antworten automatisch löschen nach (Tagen)" hint="0 = nie. Empfehlung: so kurz wie für das Projekt nötig.">
            <Input type="number" min={0} max={3650} value={f.retentionDays} onChange={(e) => setF({ ...f, retentionDays: Number(e.target.value) })} style={{ width: 140 }} />
          </Field>
        </div>
      </Card>
      <ErrorNote error={save.error || del.error} />
      <ConflictHint error={save.error} onReload={onReset} />
      {history && (
        <HistoryPanel<{ title: string; questions: Question[] }>
          load={() => api.get(`/forms/${form.id}/history`)}
          loadOne={(rid) => api.get(`/forms/${form.id}/history/${rid}`)}
          preview={(d) => <><b>{d.title}</b>{'\n\n'}{d.questions.map((q, i) => `${i + 1}. ${q.label}`).join('\n')}</>}
          canRestore
          onRestore={async (rid) => { await api.post(`/forms/${form.id}/restore/${rid}`, { baseUpdatedAt: form.updatedAt }); toast('Fassung wiederhergestellt'); await onReset(); }}
          onClose={() => setHistory(false)} />
      )}
      <div className="row-between"><div className="row"><Button variant="primary" busy={save.busy} onClick={() => save.run()}>Speichern</Button><Button variant="ghost" onClick={() => setHistory(true)}>Verlauf</Button></div><Button variant="danger" busy={del.busy} onClick={() => del.run()}>Fragebogen löschen</Button></div>
    </div>
  );
}

function Share({ form, api, onChange }: { form: Form; api: ApiClient; onChange: () => void }) {
  const [password, setPassword] = useState('');
  const [expires, setExpires] = useState(form.expiresAt?.slice(0, 10) ?? '');
  const share = useAction(async (body: Record<string, unknown>) => { await api.post(`/forms/${form.id}/share`, { status: form.status, ...body }); setPassword(''); onChange(); });
  return (
    <div className="stack">
      <Card title="Status">
        <div className="row">
          <Button variant={form.status === 'open' ? 'primary' : 'default'} busy={share.busy} onClick={() => share.run({ status: 'open' })}>Öffnen</Button>
          <Button busy={share.busy} disabled={form.status !== 'open'} onClick={() => share.run({ status: 'closed' })}>Schließen</Button>
          <Button variant="ghost" busy={share.busy} disabled={form.status === 'draft'} onClick={() => share.run({ status: 'draft' })}>Zurück auf Entwurf</Button>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>Offene Fragebögen sehen auch Kundenzugänge mit Recht auf Fragebögen im Projekt.</p>
      </Card>
      {form.link && (
        <Card title="Öffentlicher Link">
          <div className="stack">
            <p className="small muted">Funktioniert ohne Anmeldung, auch für Personen ohne Kundenzugang.</p>
            <CopyField value={form.link} />
            <div className="row"><Button variant="ghost" onClick={() => share.run({ renewLink: true })}>Neuen Link erzeugen (alter wird ungültig)</Button></div>
            <div className="grid">
              <Field label={form.hasPassword ? 'Passwort ist gesetzt – neues Passwort' : 'Passwort (optional)'}>
                <div className="copy"><Input value={password} onChange={(e) => setPassword(e.target.value)} /><Button disabled={password.length < 6} onClick={() => share.run({ password })}>Setzen</Button></div>
              </Field>
              <Field label="Gültig bis (optional)">
                <div className="copy"><Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /><Button onClick={() => share.run({ expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null })}>Übernehmen</Button></div>
              </Field>
            </div>
            {form.hasPassword && <div><Button variant="ghost" onClick={() => share.run({ removePassword: true })}>Passwort entfernen</Button></div>}
          </div>
        </Card>
      )}
      <ErrorNote error={share.error} />
    </div>
  );
}

interface Summary { total: number; questions: { id: string; label: string; type: QuestionType; answered: number; counts?: Record<string, number>; average?: number | null; samples?: string[] }[] }
function Responses({ form, api }: { form: Form; api: ApiClient }) {
  const dialog = useDialog();
  const sum = useLoad(() => api.get<Summary>(`/forms/${form.id}/summary`), [form.id]);
  const list = useLoad(() => api.get<{ id: string; respondent: string; via: string; createdAt: string; answers: Record<string, unknown> }[]>(`/forms/${form.id}/responses`), [form.id]);
  const del = useAction(async (id: string) => { if (!(await dialog.confirm('Antwort löschen?', { danger: true }))) return; await api.del(`/responses/${id}`); await Promise.all([sum.reload(), list.reload()]); });
  if (!sum.data) return sum.loading ? <Spinner /> : <ErrorNote error={sum.error} />;
  return (
    <div className="stack">
      <div className="row-between"><span>{sum.data.total} Antworten</span><a className="btn" href={api.url(`/forms/${form.id}/export.csv`)}>Als CSV (Excel)</a></div>
      {sum.data.questions.map((q) => (
        <Card key={q.id} title={q.label}>
          <p className="small muted">{q.answered} beantwortet{q.average != null && ` · Durchschnitt ${q.average}`}</p>
          {q.counts && Object.entries(q.counts).map(([k, n]) => (
            <div key={k} className="row" style={{ gap: 12 }}>
              <span style={{ width: 160 }} className="small">{k}</span>
              <div style={{ flex: 1, background: 'var(--surface2)', height: 10 }}><div style={{ width: `${sum.data!.total ? (n / sum.data!.total) * 100 : 0}%`, background: 'var(--paper)', height: '100%' }} /></div>
              <span className="small" style={{ width: 30, textAlign: 'right' }}>{n}</span>
            </div>
          ))}
          {q.samples && (q.samples.length ? <ul className="small">{q.samples.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="small muted">–</p>)}
        </Card>
      ))}
      <Card title="Einzelne Antworten">
        <div className="list">
          {(list.data ?? []).map((r) => (
            <div key={r.id} className="list-item"><div className="grow"><b>{r.respondent}</b> <span className="small muted">über {r.via} · {fmtDate(r.createdAt)}</span></div><Button variant="ghost" onClick={() => del.run(r.id)}>Löschen</Button></div>
          ))}
        </div>
        <ErrorNote error={del.error} />
      </Card>
    </div>
  );
}

/** Ausfüllen (gemeinsam für Workspace und öffentlichen Link) */
function FillForm({ form, onSubmit, busy, error, needName }: {
  form: { title: string; intro: string; questions: Question[]; consentText: string }; onSubmit: (a: { answers: Record<string, unknown>; consent: boolean; name: string; website: string }) => void; busy: boolean; error: unknown; needName: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [consent, setConsent] = useState(false);
  const [name, setName] = useState('');
  const [website, setWebsite] = useState('');
  const set = (id: string, v: unknown) => setAnswers({ ...answers, [id]: v });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); onSubmit({ answers, consent, name, website }); }}>
      <h1>{form.title}</h1>
      {form.intro && <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>{form.intro}</p>}
      {needName && <Field label="Ihr Name"><Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>}
      {form.questions.map((q) => {
        if (q.type === 'heading') return <h2 key={q.id} style={{ marginTop: 16 }}>{q.label}</h2>;
        const label = <>{q.label}{q.required && ' *'}</>;
        const v = answers[q.id];
        return (
          <Field key={q.id} label={label} hint={q.help || undefined}>
            {q.type === 'text' && <Input required={q.required} value={(v as string) ?? ''} onChange={(e) => set(q.id, e.target.value)} />}
            {q.type === 'email' && <Input type="email" required={q.required} value={(v as string) ?? ''} onChange={(e) => set(q.id, e.target.value)} />}
            {q.type === 'date' && <Input type="date" required={q.required} value={(v as string) ?? ''} onChange={(e) => set(q.id, e.target.value)} />}
            {q.type === 'textarea' && <TextArea required={q.required} value={(v as string) ?? ''} onChange={(e) => set(q.id, e.target.value)} />}
            {q.type === 'single' && <Select required={q.required} value={(v as string) ?? ''} onChange={(e) => set(q.id, e.target.value)}><option value="">Bitte wählen</option>{q.options.map((o) => <option key={o}>{o}</option>)}</Select>}
            {q.type === 'multi' && <div className="stack" style={{ gap: 6 }}>{q.options.map((o) => {
              const arr = (v as string[]) ?? [];
              return <Check key={o} checked={arr.includes(o)} onChange={(c) => set(q.id, c ? [...arr, o] : arr.filter((x) => x !== o))}>{o}</Check>;
            })}</div>}
            {q.type === 'scale' && <div className="row">{[1, 2, 3, 4, 5].map((n) => <Button key={n} type="button" variant={v === n ? 'primary' : 'default'} onClick={() => set(q.id, n)}>{n}</Button>)}</div>}
            {q.type === 'yesno' && <div className="row">{[true, false].map((b) => <Button key={String(b)} type="button" variant={v === b ? 'primary' : 'default'} onClick={() => set(q.id, b)}>{b ? 'Ja' : 'Nein'}</Button>)}</div>}
          </Field>
        );
      })}
      {/* Honigtopf für Bots, für Menschen unsichtbar */}
      <input className="sr" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
      {form.consentText && <Check checked={consent} onChange={setConsent}>{form.consentText}</Check>}
      <ErrorNote error={error} />
      <div><Button variant="primary" type="submit" busy={busy} disabled={!!form.consentText && !consent}>Absenden</Button></div>
    </form>
  );
}

function AnswerInWorkspace({ form, api, canAnswer, onBack }: { form: Form; api: ApiClient; canAnswer: boolean; onBack: () => void }) {
  const [thanks, setThanks] = useState<string | null>(null);
  const send = useAction(async (a: { answers: Record<string, unknown>; consent: boolean }) => { setThanks((await api.post<{ thanks: string }>(`/forms/${form.id}/answer`, a)).thanks); });
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <div><Button variant="ghost" onClick={onBack}>← Alle Fragebögen</Button></div>
      {thanks ? <Card><h2>{thanks}</h2></Card> : canAnswer ? <FillForm form={form} needName={false} busy={send.busy} error={send.error} onSubmit={(a) => send.run(a)} /> : (
        <Card title={form.title}><p className="muted">Sie können diesen Fragebogen ansehen, aber nicht beantworten.</p>{form.questions.map((q) => <p key={q.id}>{q.label}</p>)}</Card>
      )}
    </div>
  );
}

/** Öffentliche Seite /o/questionnaires/f/:token */
function PublicForm({ api, params }: PublicViewProps) {
  const token = params.token;
  const first = useLoad(() => api.get<any>(`/f/${token}`), [token]);
  const [form, setForm] = useState<any>(null);
  const [password, setPassword] = useState('');
  const [thanks, setThanks] = useState<string | null>(null);
  const open = useAction(async () => setForm(await api.post(`/f/${token}/open`, { password })));
  const send = useAction(async (a: { answers: Record<string, unknown>; consent: boolean; name: string; website: string }) => {
    setThanks((await api.post<{ thanks: string }>(`/f/${token}`, { ...a, ...(password ? { password } : {}), ...(a.website ? {} : { website: undefined }) })).thanks);
  });
  if (first.loading) return <Spinner />;
  if (first.error) return <ErrorNote error={first.error} />;
  if (thanks) return <Card><h2>{thanks}</h2></Card>;
  const f = form ?? (first.data.needsPassword ? null : first.data);
  if (!f) {
    return (
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void open.run(); }}>
        <h1>{first.data.title}</h1>
        <Field label="Passwort"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus /></Field>
        <ErrorNote error={open.error} />
        <div><Button variant="primary" type="submit" busy={open.busy}>Öffnen</Button></div>
      </form>
    );
  }
  return <FillForm form={f} needName={f.askName} busy={send.busy} error={send.error} onSubmit={(a) => send.run(a)} />;
}

export default defineWebModule({
  id: 'questionnaires', name: 'Fragebögen', icon: 'form', View: QuestionnairesView,
  publicPages: [{ path: 'f/:token', View: PublicForm }]
});
