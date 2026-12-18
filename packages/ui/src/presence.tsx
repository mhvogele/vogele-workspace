/**
 * Anwesenheit: meldet alle 15 Sekunden „ich habe X offen“ und zeigt, wer sonst gerade da ist.
 * Die Meldefunktion kommt aus den Modul-Props (`presence`), damit dieses Paket keine API kennt.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { ViewActive } from './index';

/** Eine Person, die gerade etwas ansieht oder bearbeitet. */
export interface Viewer {
  key: string;
  name: string;
  kind: 'user' | 'guest';
  editing: boolean;
  since: string;
}
type Beat = (resource: string, opts?: { editing?: boolean; leave?: boolean }) => Promise<Viewer[]>;

/** So oft meldet die Oberfläche „ich bin noch da“. */
export const PRESENCE_INTERVAL_MS = 15_000;

/** Meldet Anwesenheit für `resource` (null = nichts offen) und liefert die anderen Anwesenden. */
export function usePresence(beat: Beat | undefined, resourceIn: string | null, editing = false): Viewer[] {
  // Ansicht im Hintergrund: abmelden, als wäre nichts offen
  const active = useContext(ViewActive);
  const resource = active ? resourceIn : null;
  const [viewers, setViewers] = useState<Viewer[]>([]);
  // Funktion und Bearbeiten-Status über Refs: die Shell erzeugt `beat` bei jedem Rendern neu.
  const beatRef = useRef(beat);
  beatRef.current = beat;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const has = !!beat;
  useEffect(() => {
    if (!has || !resource) {
      setViewers([]);
      return;
    }
    let alive = true;
    const tick = () =>
      beatRef
        .current?.(resource, { editing: editingRef.current })
        .then((v) => alive && setViewers(v))
        .catch(() => undefined);
    void tick();
    const id = setInterval(tick, PRESENCE_INTERVAL_MS);
    return () => {
      alive = false;
      clearInterval(id);
      void beatRef.current?.(resource, { leave: true }).catch(() => undefined);
    };
  }, [has, resource]);
  // Wechsel zwischen Ansehen und Bearbeiten sofort melden
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (resource)
      void beatRef
        .current?.(resource, { editing })
        .then(setViewers)
        .catch(() => undefined);
  }, [resource, editing]);
  return viewers;
}

/** Zeigt, wer gerade da ist; warnt, wenn jemand anderes bearbeitet. */
export function PresenceBar({ viewers }: { viewers: Viewer[] }) {
  if (!viewers.length) return null;
  const editors = viewers.filter((v) => v.editing);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="presence" aria-live="polite">
        <span className="muted">Gerade hier:</span>
        {viewers.map((v) => (
          <span key={v.key} className={`who${v.editing ? ' editing' : ''}`} title={v.editing ? 'bearbeitet gerade' : 'sieht sich das an'}>
            <span className="dot" />
            {v.name}
            {v.kind === 'guest' ? ' (Kunde)' : ''}
          </span>
        ))}
      </div>
      {editors.length > 0 && (
        <div className="presence-warn">
          {editors.map((e) => e.name).join(', ')} {editors.length === 1 ? 'bearbeitet' : 'bearbeiten'} das gerade. Beim Speichern gewinnt,
          wer zuerst speichert; der andere bekommt einen Hinweis.
        </div>
      )}
    </div>
  );
}
