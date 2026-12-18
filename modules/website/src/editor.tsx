/**
 * Texteditor für einen Block: Formatleiste, Speichern mit Schutz gegen Überschreiben,
 * Verlauf, Anhänge und (für VOGELE) Claude-Entwurf.
 *
 * Gespeichert wird bereinigtes HTML (siehe html.ts). Eingefügter Text kommt immer als
 * reiner Text an, damit keine fremden Formate aus Word oder Webseiten hereinrutschen.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModuleViewProps } from '@vw/sdk/web';
import { Button, ConflictHint, ErrorNote, FileButton, HistoryPanel, Input, fmtDate, fmtSize, useAction, useDialog } from '@vw/ui';
import { cleanHtml, hasOpenQuestion } from './html';
import type { Block } from './types';

/** Dateitypen für Anhänge an Blöcken (Dateiauswahl). */
export const ATTACH_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.pdf,.doc,.docx';

type Props = {
  block: Block;
  api: ModuleViewProps['api'];
  editable: boolean;
  /** VOGELE (darf alle Anhänge entfernen) */
  staff: boolean;
  principalId: string;
  aiEnabled: boolean;
  toast: (m: string) => void;
  /** Nach Speichern, Hochladen usw.: Daten neu laden */
  onChanged: () => Promise<void> | void;
  /** Meldet, ob gerade ungespeicherte Änderungen offen sind */
  onDirty?: (id: string, dirty: boolean) => void;
  compact?: boolean;
};

const TOOLS: { label: string; title: string; run: () => void }[] = [
  { label: 'B', title: 'Fett (Strg+B)', run: () => document.execCommand('bold') },
  { label: 'I', title: 'Kursiv (Strg+I)', run: () => document.execCommand('italic') },
  { label: 'U', title: 'Unterstrichen (Strg+U)', run: () => document.execCommand('underline') },
  { label: 'Kicker', title: 'Kleine Zeile über der Überschrift', run: () => document.execCommand('formatBlock', false, 'h6') },
  { label: 'Headline', title: 'Überschrift', run: () => document.execCommand('formatBlock', false, 'h2') },
  { label: 'Zwischen', title: 'Zwischenüberschrift', run: () => document.execCommand('formatBlock', false, 'h3') },
  { label: 'Absatz', title: 'Normaler Absatz', run: () => document.execCommand('formatBlock', false, 'p') },
  { label: '• Liste', title: 'Aufzählung', run: () => document.execCommand('insertUnorderedList') }
];

/** Gespeicherter Text als HTML zum Anzeigen (zur Sicherheit noch einmal bereinigt) */
export function Rendered({ html, className = 'ws-text' }: { html: string; className?: string }) {
  return html ? (
    <div className={className} dangerouslySetInnerHTML={{ __html: cleanHtml(html) }} />
  ) : (
    <p className="ws-empty">Noch kein Text.</p>
  );
}

/** Editor für einen Block: Text, Anhänge, offene Fragen, optional Claude. */
export function BlockEditor({ block, api, editable, staff, principalId, aiEnabled, toast, onChanged, onDirty, compact }: Props) {
  const dialog = useDialog();
  const ref = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState({ html: block.html, at: block.textUpdatedAt });
  const [dirty, setDirtyState] = useState(false);
  const [history, setHistory] = useState(false);
  const [instruction, setInstruction] = useState('');
  const dirtyRef = useRef(false);
  const setDirty = useCallback(
    (d: boolean) => {
      dirtyRef.current = d;
      setDirtyState(d);
      onDirty?.(block.id, d);
    },
    [block.id, onDirty]
  );

  // Neuer Stand vom Server (jemand anderes hat gespeichert): übernehmen, solange hier nichts offen ist
  useEffect(() => {
    if (block.textUpdatedAt === base.at) return;
    if (dirtyRef.current) return;
    setBase({ html: block.html, at: block.textUpdatedAt });
    if (ref.current) ref.current.innerHTML = cleanHtml(block.html);
  }, [block.textUpdatedAt, block.html, base.at]);

  useEffect(() => {
    if (ref.current) ref.current.innerHTML = cleanHtml(base.html);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirty?.(block.id, false), [block.id, onDirty]);

  const current = () => cleanHtml(ref.current?.innerHTML ?? '');
  const save = useAction(async () => {
    const r = await api.put<{ html: string; textUpdatedAt: string }>(`/blocks/${block.id}/text`, {
      html: current(),
      baseUpdatedAt: base.at
    });
    setBase({ html: r.html, at: r.textUpdatedAt });
    if (ref.current) ref.current.innerHTML = r.html;
    setDirty(false);
    toast('Text gespeichert');
    await onChanged();
  });
  const discard = async () => {
    if (!(await dialog.confirm('Änderungen an diesem Text verwerfen?', { ok: 'Verwerfen', danger: true }))) return;
    if (ref.current) ref.current.innerHTML = cleanHtml(base.html);
    setDirty(false);
    save.setError(null);
  };
  /** Nach einem Konflikt: aktuellen Stand holen. Der eigene Text wird vorher in die Zwischenablage kopiert. */
  const reload = async () => {
    const mine = ref.current?.innerText ?? '';
    try {
      await navigator.clipboard?.writeText(mine);
      toast('Dein Text liegt in der Zwischenablage');
    } catch {
      /* ohne Zwischenablage */
    }
    const r = await api.get<{ html: string; textUpdatedAt: string }>(`/blocks/${block.id}`);
    setBase({ html: r.html, at: r.textUpdatedAt });
    if (ref.current) ref.current.innerHTML = cleanHtml(r.html);
    setDirty(false);
    save.setError(null);
    await onChanged();
  };
  const draft = useAction(async () => {
    const r = await api.post<{ html: string }>(`/blocks/${block.id}/draft`, { instruction });
    if (ref.current) ref.current.innerHTML = r.html;
    setDirty(true);
    setInstruction('');
  });
  const upload = useAction(async (files: File[]) => {
    await api.upload(`/blocks/${block.id}/files`, files);
    toast(files.length > 1 ? `${files.length} Anhänge hochgeladen` : 'Anhang hochgeladen');
    await onChanged();
  });
  const removeFile = useAction(async (fid: string, name: string) => {
    if (!(await dialog.confirm(`Anhang „${name}“ entfernen?`, { ok: 'Entfernen', danger: true }))) return;
    await api.del(`/files/${fid}`);
    await onChanged();
  });

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      if (dirtyRef.current) void save.run();
    }
  };
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  };

  const open = hasOpenQuestion(dirty ? current() : base.html);
  return (
    <div className={`ws-editor${compact ? ' compact' : ''}`}>
      {editable ? (
        <>
          <div className="ws-tools" role="toolbar" aria-label="Format">
            {TOOLS.map((t) => (
              <button
                key={t.label}
                type="button"
                title={t.title}
                onMouseDown={(e) => {
                  e.preventDefault();
                  ref.current?.focus();
                  t.run();
                  setDirty(true);
                }}
              >
                {t.label}
              </button>
            ))}
            <button
              type="button"
              title="Rückgängig (Strg+Z)"
              onMouseDown={(e) => {
                e.preventDefault();
                document.execCommand('undo');
                setDirty(current() !== cleanHtml(base.html));
              }}
            >
              ↶
            </button>
          </div>
          <div
            ref={ref}
            className="ws-text ws-edit"
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label={`Text für ${block.label}`}
            data-placeholder="Text hier eingeben … Offene Fragen in [eckige Klammern]."
            onInput={() => setDirty(current() !== cleanHtml(base.html))}
            onKeyDown={onKey}
            onPaste={onPaste}
            onFocus={() => {
              document.execCommand('defaultParagraphSeparator', false, 'p');
            }}
          />
        </>
      ) : (
        <Rendered html={base.html} />
      )}
      <div className="ws-meta">
        {open && (
          <span className="ws-q" title="Im Text stehen Fragen in eckigen Klammern">
            Offene Fragen
          </span>
        )}
        <span className="muted small">
          {base.html ? `Zuletzt ${fmtDate(base.at)} · ${block.textUpdatedByName || '–'}` : 'Noch kein Text'}
        </span>
      </div>
      <ErrorNote error={save.error || draft.error || upload.error || removeFile.error} />
      <ConflictHint error={save.error} onReload={reload} />
      {aiEnabled && editable && (
        <div className="copy">
          <Input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Claude: z. B. Schreib einen Einleitungstext, 3 Sätze"
            aria-label="Anweisung an Claude"
          />
          <Button busy={draft.busy} disabled={instruction.trim().length < 3} onClick={() => draft.run()}>
            Entwurf
          </Button>
        </div>
      )}
      <div className="ws-files">
        {block.files.map((f) => (
          <span key={f.id} className="ws-file">
            <a href={api.url(`/files/${f.id}`)} target="_blank" rel="noreferrer" title={`${f.createdByName} · ${fmtDate(f.createdAt)}`}>
              {f.name}
            </a>
            <small>{fmtSize(f.size)}</small>
            {editable && (staff || f.createdBy === principalId) && (
              <button type="button" aria-label={`${f.name} entfernen`} title="Entfernen" onClick={() => removeFile.run(f.id, f.name)}>
                ×
              </button>
            )}
          </span>
        ))}
      </div>
      <div className="row-between">
        <div className="row">
          {editable && (
            <FileButton accept={ATTACH_ACCEPT} multiple busy={upload.busy} onFiles={(f) => upload.run(f)}>
              Anhang
            </FileButton>
          )}
          <Button variant="ghost" onClick={() => setHistory(true)}>
            Verlauf
          </Button>
        </div>
        {editable && (
          <div className="row">
            {dirty && (
              <Button variant="ghost" onClick={discard}>
                Verwerfen
              </Button>
            )}
            <Button variant="primary" busy={save.busy} disabled={!dirty} onClick={() => save.run()}>
              Speichern
            </Button>
          </div>
        )}
      </div>
      {history && (
        <HistoryPanel<{ html: string }>
          title={`Verlauf: ${block.label}`}
          load={() => api.get(`/blocks/${block.id}/history`)}
          loadOne={(rid) => api.get(`/blocks/${block.id}/history/${rid}`)}
          preview={(d) => <Rendered html={d.html} />}
          canRestore={editable}
          onRestore={async (rid) => {
            const r = await api.post<{ html: string; textUpdatedAt: string }>(`/blocks/${block.id}/restore/${rid}`, {
              baseUpdatedAt: base.at
            });
            setBase({ html: r.html, at: r.textUpdatedAt });
            if (ref.current) ref.current.innerHTML = r.html;
            setDirty(false);
            toast('Fassung wiederhergestellt');
            await onChanged();
          }}
          onClose={() => setHistory(false)}
        />
      )}
    </div>
  );
}
