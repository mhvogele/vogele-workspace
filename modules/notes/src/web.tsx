/** Notizen – Oberfläche */
import { useEffect, useState } from 'react';
import { defineWebModule, type ModuleViewProps } from '@vw/sdk/web';
import { allows } from '@vw/sdk/shared';
import { Badge, Button, Check, Empty, ErrorNote, Field, Input, Markdown, Spinner, TextArea, fmtDate, useAction, useLoad } from '@vw/ui';

interface Note { id: string; title: string; body: string; pinned: boolean; internal: boolean; createdBy: string; createdByName: string; updatedByName: string; updatedAt: string }

function NotesView({ api, level, principal, subpath, navigate, aiEnabled, toast }: ModuleViewProps) {
  const notes = useLoad(() => api.get<Note[]>('/notes'));
  const current = notes.data?.find((n) => n.id === subpath) ?? null;
  const canWrite = allows(level, 'edit');
  const create = useAction(async () => {
    const n = await api.post<Note>('/notes', { title: 'Neue Notiz' });
    await notes.reload(); navigate(n.id);
  });
  if (notes.loading && !notes.data) return <Spinner />;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) 1fr', gap: 24 }}>
      <aside className="stack" style={{ gap: 8 }}>
        {canWrite && <Button variant="primary" busy={create.busy} onClick={() => create.run()}>Neue Notiz</Button>}
        <div className="list">
          {(notes.data ?? []).map((n) => (
            <div key={n.id} className="list-item is-link" style={{ background: n.id === subpath ? 'var(--surface)' : undefined }} onClick={() => navigate(n.id)}>
              <div className="grow"><b>{n.pinned && '📌 '}{n.title}</b><div className="small muted">{fmtDate(n.updatedAt)} · {n.updatedByName}</div></div>
              {n.internal && <Badge>intern</Badge>}
            </div>
          ))}
        </div>
        {notes.data?.length === 0 && <p className="muted small">Noch keine Notizen.</p>}
        <ErrorNote error={notes.error || create.error} />
      </aside>
      <div>
        {current ? (
          <NoteEditor key={current.id} note={current} api={api} editable={canWrite && (principal.kind === 'user' || current.createdBy === principal.id)}
            staff={principal.kind === 'user'} aiEnabled={aiEnabled && level === 'manage'} toast={toast}
            onSaved={() => notes.reload()} onDeleted={() => { navigate(''); void notes.reload(); }} />
        ) : <Empty title="Notiz auswählen">{canWrite ? 'Oder eine neue anlegen.' : ''}</Empty>}
      </div>
    </div>
  );
}

function NoteEditor({ note, api, editable, staff, aiEnabled, toast, onSaved, onDeleted }: {
  note: Note; api: ModuleViewProps['api']; editable: boolean; staff: boolean; aiEnabled: boolean; toast: (m: string) => void; onSaved: () => void; onDeleted: () => void;
}) {
  const [f, setF] = useState({ title: note.title, body: note.body, pinned: note.pinned, internal: note.internal });
  const [preview, setPreview] = useState(!editable);
  const [instruction, setInstruction] = useState('');
  const dirty = f.title !== note.title || f.body !== note.body || f.pinned !== note.pinned || f.internal !== note.internal;
  const save = useAction(async () => { await api.put(`/notes/${note.id}`, { ...f, baseUpdatedAt: note.updatedAt }); toast('Gespeichert'); onSaved(); });
  const del = useAction(async () => { if (!confirm('Notiz löschen?')) return; await api.del(`/notes/${note.id}`); onDeleted(); });
  const draft = useAction(async () => {
    const r = await api.post<{ text: string }>('/draft', { instruction, current: f.body });
    setF((x) => ({ ...x, body: r.text })); setInstruction(''); setPreview(false);
  });
  // Strg+S speichert
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === 's' && editable) { e.preventDefault(); void save.run(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [editable, save]);
  if (!editable) return <div className="card"><h2>{note.title}</h2><Markdown text={note.body} /></div>;
  return (
    <div className="stack">
      <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} style={{ fontSize: 20, fontWeight: 600 }} aria-label="Titel" />
      <div className="row-between">
        <div className="row">
          <Check checked={f.pinned} onChange={(v) => setF({ ...f, pinned: v })}>Anheften</Check>
          {staff && <Check checked={f.internal} onChange={(v) => setF({ ...f, internal: v })}>Nur intern (Kunden sehen sie nicht)</Check>}
        </div>
        <Button variant="ghost" onClick={() => setPreview(!preview)}>{preview ? 'Bearbeiten' : 'Vorschau'}</Button>
      </div>
      {preview ? <div className="card"><Markdown text={f.body} /></div> : (
        <TextArea style={{ minHeight: 360 }} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder="Markdown: # Überschrift, **fett**, - Liste" />
      )}
      {aiEnabled && (
        <Field label="Claude" hint={f.body ? 'Claude überarbeitet den Text oben nach Ihrer Anweisung.' : 'Claude schreibt einen neuen Text.'}>
          <div className="copy"><Input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="z. B. Schreib einen Teaser für die Startseite, 3 Sätze" /><Button busy={draft.busy} disabled={instruction.trim().length < 3} onClick={() => draft.run()}>Schreiben</Button></div>
        </Field>
      )}
      <ErrorNote error={save.error || del.error || draft.error} />
      <div className="row-between">
        <Button variant="primary" busy={save.busy} disabled={!dirty} onClick={() => save.run()}>Speichern</Button>
        <Button variant="danger" busy={del.busy} onClick={() => del.run()}>Löschen</Button>
      </div>
    </div>
  );
}

export default defineWebModule({ id: 'notes', name: 'Notizen', icon: 'note', View: NotesView });
