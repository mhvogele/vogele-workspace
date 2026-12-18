/**
 * Gemeinsame Bausteine der Oberfläche im VOGELE-Look.
 * Shell und Module benutzen nur diese Bausteine, damit alles gleich aussieht.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type Ref,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  createContext,
  useContext
} from 'react';

/** Farben aus der Palette „SB 2026“ (auch für Projekte) */
export const PALETTE = ['#2d3f54', '#004c94', '#3c93fa', '#028183', '#1dbd8e', '#73cc80'];

/**
 * Macht ein Element (Karte, Listenzeile) wie eine Schaltfläche bedienbar: per Tab erreichbar,
 * mit Enter oder Leertaste auslösbar und für Screenreader als Schaltfläche erkennbar.
 * Nur für Elemente, die selbst keine Schaltflächen enthalten; sonst echten <button> oder Link nehmen.
 */
export function clickable(onActivate: () => void) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    onClick: onActivate,
    onKeyDown: (e: { key: string; target: unknown; currentTarget: unknown; preventDefault: () => void }) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onActivate();
    }
  };
}

/** Verbindet CSS-Klassen und lässt leere weg. */
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Schaltfläche mit Varianten und Ladezustand. */
export function Button({
  variant = 'default',
  busy,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> } & {
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  busy?: boolean;
}) {
  return (
    <button {...rest} disabled={rest.disabled || busy} className={cx('btn', `btn-${variant}`, busy && 'is-busy', className)}>
      {children}
    </button>
  );
}

/** Beschriftetes Formularfeld mit optionalem Hinweis. */
export function Field({
  label,
  hint,
  children,
  className
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cx('field', className)}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/** Einzeiliges Eingabefeld. */
export const Input = (p: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) => (
  <input {...p} className={cx('input', p.className)} />
);
/** Mehrzeiliges Eingabefeld (nur für reinen Text, sonst RichText). */
export const TextArea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea {...p} className={cx('input', 'textarea', p.className)} />
);
/** Auswahlliste. */
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx('input', p.className)} />;

/** Kontrollkästchen mit Beschriftung. */
export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** Karte mit Titel und Aktionen. */
export function Card({
  title,
  actions,
  children,
  className
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <header className="card-head">
          <h3>{title}</h3>
          <div className="row">{actions}</div>
        </header>
      )}
      {children}
    </section>
  );
}

/** Hinweis bei leeren Listen. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}

/** Kleine Markierung (Status). */
export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'ok' | 'warn' | 'info' | 'off'; children: ReactNode }) {
  return <span className={cx('badge', `badge-${tone}`)}>{children}</span>;
}

/** Ladeanzeige. */
export function Spinner() {
  return <div className="spinner" role="status" aria-label="Lädt" />;
}

/** Zeigt eine Fehlermeldung verständlich an (oder nichts). */
export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <p className="error" role="alert">
      {msg}
    </p>
  );
}

/** Dialogfenster mit Titel; schließt mit Esc und Klick daneben. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'modal-wide')} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="x" onClick={onClose} aria-label="Schließen">
            ×
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

/** Feld mit Link und „Kopieren“-Knopf */
export function CopyField({ value, label = 'Link' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copy">
      <Input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <Button
        onClick={async () => {
          await navigator.clipboard?.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? 'Kopiert' : 'Kopieren'}
      </Button>
    </div>
  );
}

/** Lädt Daten und bietet `reload`. */
/**
 * Ist die Ansicht gerade sichtbar? Die Shell hält besuchte Modul-Ansichten im Hintergrund
 * offen (schneller Tab-Wechsel) und setzt hier `false`. Beim Zurückkehren laden alle
 * `useLoad` still neu, ohne die alten Daten vorher wegzuwerfen.
 */
export const ViewActive = createContext(true);

/** Lädt Daten beim Anzeigen und bei Änderung von `deps`; mit `reload` und stillem Neuladen. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fnRef.current());
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    void reload();
  }, deps);
  // Wieder sichtbar geworden: im Hintergrund auffrischen
  const active = useContext(ViewActive);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) void reload();
    wasActive.current = active;
  }, [active, reload]);
  return { data, error, loading, reload, setData };
}

/** Führt eine Aktion aus und merkt sich „läuft“ und Fehler. */
export function useAction<A extends unknown[], R>(fn: (...a: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Sperre über eine Ref statt nur über den State: ein Doppelklick im selben Takt löst sonst zweimal aus.
  const running = useRef(false);
  const run = useCallback(
    async (...a: A): Promise<R | undefined> => {
      if (running.current) return undefined;
      running.current = true;
      setBusy(true);
      setError(null);
      try {
        return await fn(...a);
      } catch (e) {
        setError(e);
        return undefined;
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [fn]
  );
  return { run, busy, error, setError };
}

/** Datum (optional mit Uhrzeit) im deutschen Format. */
export const fmtDate = (iso: string | null | undefined, withTime = true) => {
  if (!iso) return '–';
  const d = new Date(iso);
  return d.toLocaleString('de-DE', withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
};

/** Dateigröße als KB oder MB. */
export const fmtSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Tabs innerhalb einer Seite */
export function Tabs<T extends string>({
  value,
  onChange,
  items
}: {
  value: T;
  onChange: (v: T) => void;
  items: { id: T; label: ReactNode }[];
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((i) => (
        <button
          key={i.id}
          role="tab"
          aria-selected={value === i.id}
          className={cx('tab', value === i.id && 'is-active')}
          onClick={() => onChange(i.id)}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}

/** Datei-Auswahl als Knopf */
export function FileButton({
  accept,
  multiple,
  onFiles,
  children,
  busy
}: {
  accept?: string;
  multiple?: boolean;
  onFiles: (f: File[]) => void;
  children: ReactNode;
  busy?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          const f = [...(e.target.files ?? [])];
          e.target.value = '';
          if (f.length) onFiles(f);
        }}
      />
      <Button busy={busy} onClick={() => ref.current?.click()}>
        {children}
      </Button>
    </>
  );
}

/** Kleines Markdown (Überschriften, fett, kursiv, Listen, Links) – sicher, ohne HTML */
export function Markdown({ text }: { text: string }) {
  // Auch Anführungszeichen maskieren, sonst kann eine Link-Adresse aus dem href-Attribut ausbrechen.
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const inline = (s: string) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const out: string[] = [];
  let list = false;
  for (const line of text.split('\n')) {
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    const li = line.match(/^\s*[-*]\s+(.*)$/);
    if (li) {
      if (!list) {
        out.push('<ul>');
        list = true;
      }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    if (list) {
      out.push('</ul>');
      list = false;
    }
    if (h) out.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return <div className="md" dangerouslySetInnerHTML={{ __html: out.join('') }} />;
}

export { DialogProvider, useDialog, ConflictHint, type Dialogs } from './dialogs';
export { usePresence, PresenceBar, type Viewer } from './presence';
export { HistoryPanel, type RevisionInfo } from './history';
export { RichText, RichView } from './richtext';
