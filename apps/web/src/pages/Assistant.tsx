import { useRef, useState, type FormEvent } from 'react';
import { Button, ErrorNote, TextArea, useAction } from '@vw/ui';
import { api } from '../api';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

/** Claude-Assistent im Projekt (nur VOGELE, nur wenn Claude an ist). Gespräche werden nicht gespeichert. */
export function Assistant({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const send = useAction(async (e?: FormEvent) => {
    e?.preventDefault();
    const msg = text.trim();
    if (!msg) return;
    const next: Turn[] = [...turns, { role: 'user', content: msg }];
    setTurns(next);
    setText('');
    const r = await api.post<{ answer: string }>(`/api/projects/${projectId}/assistant`, { messages: next.slice(-20) });
    setTurns([...next, { role: 'assistant', content: r.answer }]);
    setTimeout(() => log.current?.scrollTo({ top: 1e9, behavior: 'smooth' }), 0);
  });
  return (
    <>
      {open && (
        <div className="assistant-panel" role="dialog" aria-label="Claude">
          <div className="row-between" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
            <b>Claude</b>
            <div className="row">
              <Button variant="ghost" onClick={() => setTurns([])}>
                Neu
              </Button>
              <button className="x" onClick={() => setOpen(false)} aria-label="Schließen">
                ×
              </button>
            </div>
          </div>
          <div className="assistant-log" ref={log}>
            {turns.length === 0 && (
              <p className="muted small">
                Fragen Sie nach Texten, Ideen oder Formulierungen. Claude kennt die Projektbeschreibung und einen Auszug der Inhalte, ändert
                aber selbst nichts.
              </p>
            )}
            {turns.map((t, i) => (
              <div key={i} className={t.role === 'user' ? 'bubble me' : 'bubble'}>
                {t.content}
              </div>
            ))}
            {send.busy && <div className="bubble muted">…</div>}
            <ErrorNote error={send.error} />
          </div>
          <form className="assistant-form" onSubmit={send.run}>
            <TextArea
              style={{ minHeight: 44, height: 44 }}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Nachricht an Claude"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send.run();
                }
              }}
            />
            <Button variant="primary" busy={send.busy} type="submit">
              Senden
            </Button>
          </form>
        </div>
      )}
      <div className="assistant">
        <Button variant="primary" onClick={() => setOpen(!open)}>
          {open ? 'Claude schließen' : 'Claude fragen'}
        </Button>
      </div>
    </>
  );
}
