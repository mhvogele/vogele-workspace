/**
 * Notizen – Oberfläche im Stil von Google Notizen / Microsoft Kurznotizen:
 * Kacheln mit Vorschau, oben eine Zeile „Notiz schreiben …“, angeheftete Notizen zuerst.
 *
 * Eine geöffnete Notiz erscheint zuerst in der Lese-Ansicht (Präsentation), bearbeitet wird
 * erst nach „Bearbeiten“. Checklisten lassen sich direkt in Kachel und Lese-Ansicht abhaken.
 * Eine neue Notiz wird erst beim Speichern angelegt, leere Notizen entstehen nicht mehr.
 */
import { useEffect, useRef, useState } from 'react';
import { defineWebModule, type ModuleViewProps } from '@vw/sdk/web';
import { allows } from '@vw/sdk/shared';
import { textOf } from '@vw/sdk/html';
import {
  useDialog, ConflictHint, usePresence, PresenceBar, HistoryPanel, Badge, Button, Check, ErrorNote, Field, Input,
  RichText, RichView, Spinner, fmtDate, useAction, useLoad
} from '@vw/ui';
import './notes.css';

interface Note { id: string; title: string; body: string; pinned: boolean; internal: boolean; createdBy: string; createdByName: string; updatedByName: string; updatedAt: string }
type Api = ModuleViewProps['api'];

function NotesView(props: ModuleViewProps) {
  const { api, level, principal, subpath, navigate } = props;
  const notes = useLoad(() => api.get<Note[]>('/notes'));
  const [round, setRound] = useState(0);
  const [q, setQ] = useState('');
  const canWrite = allows(level, 'edit');
  const staff = principal.kind === 'user';
  const mayEdit = (n: Note) => canWrite && (staff || n.createdBy === principal.id);
  const current = notes.data?.find((n) => n.id === subpath) ?? null;

  /** Häkchen in einer Kachel setzen: sofort speichern */
  const toggle = useAction(async (n: Note, body: string) => {
    await api.put(`/notes/${n.id}`, { body, baseUpdatedAt: n.updatedAt });
    await notes.reload();
  });

  if (notes.loading && !notes.data) return <Spinner />;

  if (subpath && current) {
    return (
      <NoteDetail key={`${current.id}-${round}`} note={current} {...props} editable={mayEdit(current)} staff={staff}
        aiEnabled={props.aiEnabled && level === 'manage'}
        onBack={() => navigate('')} onSaved={() => notes.reload()}
        onReset={async () => { await notes.reload(); setRound((x) => x + 1); }}
        onDeleted={() => { navigate(''); void notes.reload(); }} />
    );
  }

  const term = q.trim().toLowerCase();
  const list = (notes.data ?? []).filter((n) => !term || `${n.title} ${textOf(n.body)}`.toLowerCase().includes(term));
  const pinned = list.filter((n) => n.pinned);
  const others = list.filter((n) => !n.pinned);
  const grid = (items: Note[]) => (
    <div className="nt-grid">
      {items.map((n) => (
        <article key={n.id} className="nt-card" tabIndex={0} onClick={() => navigate(n.id)} onKeyDown={(e) => e.key === 'Enter' && navigate(n.id)}>
          <div className="nt-card-head">
            <h3>{n.title}</h3>
            {n.internal && <Badge>intern</Badge>}
          </div>
          <div className="nt-card-body">
            <RichView html={n.body} onToggle={mayEdit(n) ? (body) => void toggle.run(n, body) : undefined} />
          </div>
          <div className="nt-card-foot">{fmtDate(n.updatedAt)} · {n.updatedByName}</div>
        </article>
      ))}
    </div>
  );

  return (
    <div className="nt">
      <div className="nt-top">
        {canWrite ? <Composer api={api} staff={staff} onCreated={() => notes.reload()} toast={props.toast} /> : <div />}
        <Input className="nt-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Notizen durchsuchen …" aria-label="Notizen durchsuchen" />
      </div>
      <ErrorNote error={notes.error || toggle.error} />
      {pinned.length > 0 && <><div className="nt-section">Angeheftet</div>{grid(pinned)}</>}
      {pinned.length > 0 && others.length > 0 && <div className="nt-section">Weitere</div>}
      {grid(others)}
      {notes.data?.length === 0 && <p className="muted nt-empty">Noch keine Notizen.{canWrite ? ' Oben einfach losschreiben.' : ''}</p>}
      {notes.data && notes.data.length > 0 && list.length === 0 && <p className="muted nt-empty">Keine Notiz passt zu „{q}“.</p>}
    </div>
  );
}

/** Die Zeile „Notiz schreiben …“: klappt auf, legt die Notiz erst beim Speichern an */
function Composer({ api, staff, onCreated, toast }: { api: Api; staff: boolean; onCreated: () => void; toast: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const empty = { title: '', body: '', pinned: false, internal: false };
  const [f, setF] = useState(empty);
  const box = useRef<HTMLDivElement>(null);
  const hasContent = f.title.trim() !== '' || textOf(f.body).trim() !== '';
  const save = useAction(async () => {
    if (hasContent) {
      await api.post('/notes', { ...f, title: f.title.trim() || textOf(f.body).split('\n')[0].slice(0, 60) || 'Ohne Titel' });
      toast('Notiz angelegt');
      onCreated();
    }
    setF(empty); setOpen(false);
  });
  if (!open) return <button type="button" className="nt-compose-closed" onClick={() => setOpen(true)}>Notiz schreiben …</button>;
  return (
    <div className="nt-compose" ref={box} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) { e.preventDefault(); void save.run(); } }}>
      <input className="nt-title-input" autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Titel" aria-label="Titel" />
      <RichText value={f.body} onChange={(body) => setF((x) => ({ ...x, body }))} placeholder="Notiz schreiben … (Listen und Checklisten über die Leiste)" label="Notiz" minHeight={110} />
      <div className="row-between">
        <div className="row">
          <Check checked={f.pinned} onChange={(v) => setF({ ...f, pinned: v })}>Anheften</Check>
          {staff && <Check checked={f.internal} onChange={(v) => setF({ ...f, internal: v })}>Nur intern</Check>}
        </div>
        <div className="row">
          <Button variant="ghost" onClick={() => { setF(empty); setOpen(false); }}>Verwerfen</Button>
          <Button variant="primary" busy={save.busy} disabled={!hasContent} onClick={() => save.run()}>Speichern</Button>
        </div>
      </div>
      <ErrorNote error={save.error} />
    </div>
  );
}

function NoteDetail({ note, api, presence, editable, staff, aiEnabled, toast, onBack, onSaved, onReset, onDeleted }: ModuleViewProps & {
  note: Note; editable: boolean; staff: boolean; onBack: () => void; onSaved: () => void; onReset: () => Promise<void>; onDeleted: () => void;
}) {
  const dialog = useDialog();
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ title: note.title, body: note.body, pinned: note.pinned, internal: note.internal });
  const [instruction, setInstruction] = useState('');
  const [history, setHistory] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const dirty = f.title !== note.title || f.body !== note.body || f.pinned !== note.pinned || f.internal !== note.internal;

  const save = useAction(async () => {
    await api.put(`/notes/${note.id}`, { ...f, baseUpdatedAt: note.updatedAt });
    toast('Gespeichert'); setEditing(false); onSaved();
  });
  /** Schnelle Änderungen in der Lese-Ansicht (Häkchen, Anheften) */
  const quick = useAction(async (patch: Partial<Note>) => {
    await api.put(`/notes/${note.id}`, { ...patch, baseUpdatedAt: note.updatedAt });
    await onReset();
  });
  const del = useAction(async () => { if (!(await dialog.confirm('Notiz löschen?', { ok: 'Löschen', danger: true }))) return; await api.del(`/notes/${note.id}`); onDeleted(); });
  const draft = useAction(async () => {
    const r = await api.post<{ html: string }>('/draft', { instruction, current: f.body });
    setF((x) => ({ ...x, body: r.html })); setInstruction('');
  });
  const cancel = async () => {
    if (dirty && !(await dialog.confirm('Änderungen verwerfen?', { ok: 'Verwerfen', danger: true }))) return;
    setF({ title: note.title, body: note.body, pinned: note.pinned, internal: note.internal }); setEditing(false); save.setError(null);
  };
  const back = async () => {
    if (editing && dirty && !(await dialog.confirm('Änderungen verwerfen?', { ok: 'Verwerfen', danger: true }))) return;
    onBack();
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's' && editing) { e.preventDefault(); void save.run(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [editing, save]);
  const viewers = usePresence(presence, `note:${note.id}`, editing && dirty);
  const present = () => { const el = stage.current; if (el?.requestFullscreen) void el.requestFullscreen(); };

  return (
    <div className="nt-detail">
      <div className="nt-bar">
        <Button variant="ghost" onClick={back}>← Alle Notizen</Button>
        <div className="row">
          {!editing && <Button variant="ghost" onClick={present}>Präsentieren</Button>}
          <Button variant="ghost" onClick={() => setHistory(true)}>Verlauf</Button>
          {editable && !editing && <Button variant="ghost" busy={quick.busy} onClick={() => quick.run({ pinned: !note.pinned })}>{note.pinned ? 'Lösen' : 'Anheften'}</Button>}
          {editable && !editing && <Button variant="primary" onClick={() => setEditing(true)}>Bearbeiten</Button>}
        </div>
      </div>
      <PresenceBar viewers={viewers} />
      <ErrorNote error={quick.error || del.error} />
      <ConflictHint error={quick.error} onReload={onReset} />

      {!editing ? (
        <div className="nt-stage" ref={stage}>
          <div className="nt-paper">
            <div className="nt-paper-meta">
              {note.pinned && <span>Angeheftet</span>}
              {note.internal && <Badge>intern</Badge>}
              <span>{fmtDate(note.updatedAt)} · {note.updatedByName}</span>
            </div>
            <h1 className="nt-paper-title">{note.title}</h1>
            <RichView className="nt-paper-body" html={note.body} empty="Noch kein Text."
              onToggle={editable ? (body) => void quick.run({ body }) : undefined} />
          </div>
        </div>
      ) : (
        <div className="nt-edit stack">
          <input className="nt-title-input big" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Titel" aria-label="Titel" />
          <div className="row">
            <Check checked={f.pinned} onChange={(v) => setF({ ...f, pinned: v })}>Anheften</Check>
            {staff && <Check checked={f.internal} onChange={(v) => setF({ ...f, internal: v })}>Nur intern (Kunden sehen sie nicht)</Check>}
          </div>
          <RichText value={f.body} onChange={(body) => setF((x) => ({ ...x, body }))} autoFocus placeholder="Text …" label="Notiz" minHeight={320} />
          {aiEnabled && (
            <Field label="Claude" hint={textOf(f.body) ? 'Claude überarbeitet den Text oben nach Ihrer Anweisung.' : 'Claude schreibt einen neuen Text.'}>
              <div className="copy"><Input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="z. B. Fass das als Checkliste zusammen" /><Button busy={draft.busy} disabled={instruction.trim().length < 3} onClick={() => draft.run()}>Schreiben</Button></div>
            </Field>
          )}
          <ErrorNote error={save.error || draft.error} />
          <ConflictHint error={save.error} onReload={onReset} />
          <div className="row-between">
            <div className="row">
              <Button variant="primary" busy={save.busy} disabled={!dirty} onClick={() => save.run()}>Speichern</Button>
              <Button variant="ghost" onClick={cancel}>Abbrechen</Button>
            </div>
            <Button variant="danger" busy={del.busy} onClick={() => del.run()}>Löschen</Button>
          </div>
        </div>
      )}

      {history && (
        <HistoryPanel<{ title: string; body: string }>
          load={() => api.get(`/notes/${note.id}/history`)}
          loadOne={(rid) => api.get(`/notes/${note.id}/history/${rid}`)}
          preview={(d) => <div><h3>{d.title}</h3><RichView html={d.body} /></div>}
          canRestore={editable}
          onRestore={async (rid) => { await api.post(`/notes/${note.id}/restore/${rid}`, { baseUpdatedAt: note.updatedAt }); toast('Fassung wiederhergestellt'); await onReset(); }}
          onClose={() => setHistory(false)} />
      )}
      {editable && !editing && <div className="nt-del"><Button variant="danger" busy={del.busy} onClick={() => del.run()}>Löschen</Button></div>}
    </div>
  );
}

export default defineWebModule({ id: 'notes', name: 'Notizen', icon: 'note', View: NotesView });
