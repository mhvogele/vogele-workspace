/**
 * Verlauf eines Datensatzes: Liste der Fassungen, Vorschau, Wiederherstellen.
 * Laden und Wiederherstellen übergibt das Modul als Funktionen.
 */
import { useState, type ReactNode } from 'react';
import { Button, Empty, ErrorNote, Modal, Spinner, fmtDate, useAction, useLoad } from './index';
import { useDialog } from './dialogs';

/** Eine gespeicherte Fassung im Verlauf. */
export interface RevisionInfo {
  id: string;
  byName: string;
  createdAt: string;
  note: string;
}

/** Verlauf: Fassungen auflisten, ansehen und wiederherstellen. */
export function HistoryPanel<T>({
  title = 'Verlauf',
  load,
  loadOne,
  preview,
  onRestore,
  canRestore,
  onClose
}: {
  title?: string;
  load: () => Promise<RevisionInfo[]>;
  loadOne: (id: string) => Promise<{ data: T }>;
  preview: (data: T) => ReactNode;
  onRestore: (id: string) => Promise<void>;
  canRestore: boolean;
  onClose: () => void;
}) {
  const list = useLoad(load, []);
  const [sel, setSel] = useState<string | null>(null);
  const one = useLoad(() => (sel ? loadOne(sel) : Promise.resolve(null)), [sel]);
  const dialog = useDialog();
  const restore = useAction(async (id: string) => {
    if (
      !(await dialog.confirm('Diese Fassung wiederherstellen? Der aktuelle Stand bleibt im Verlauf erhalten.', { ok: 'Wiederherstellen' }))
    )
      return;
    await onRestore(id);
    onClose();
  });
  return (
    <Modal title={title} onClose={onClose} wide>
      {list.loading && !list.data ? (
        <Spinner />
      ) : list.error ? (
        <ErrorNote error={list.error} />
      ) : !list.data?.length ? (
        <Empty title="Noch keine früheren Fassungen." />
      ) : (
        <div className="grid-2">
          <div className="history">
            {list.data.map((r, i) => (
              <button key={r.id} className={`history-item${sel === r.id ? ' sel' : ''}`} onClick={() => setSel(r.id)}>
                <span>
                  {fmtDate(r.createdAt)} · {r.byName}
                  {i === 0 && <small> (aktuell)</small>}
                </span>
                {r.note && <small>{r.note}</small>}
              </button>
            ))}
          </div>
          <div className="stack">
            {!sel ? (
              <p className="muted">Fassung links auswählen.</p>
            ) : one.loading ? (
              <Spinner />
            ) : (
              one.data && (
                <>
                  <div className="history-preview">{preview(one.data.data)}</div>
                  {canRestore && sel !== list.data[0].id && (
                    <Button variant="primary" busy={restore.busy} onClick={() => restore.run(sel)}>
                      Diese Fassung wiederherstellen
                    </Button>
                  )}
                  <ErrorNote error={restore.error} />
                </>
              )
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
