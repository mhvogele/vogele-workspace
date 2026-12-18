/**
 * WYSIWYG-Editor für alle Module (Notizen, Beschreibungen, V-SPACE-Texte) und die passende
 * Anzeige. Gespeichert wird bereinigtes HTML (siehe @vw/sdk/html), nie Markdown.
 *
 * - mode "full": Überschriften, Absätze, Listen, nummerierte Listen, Checklisten
 * - mode "inline": nur fett, kursiv, unterstrichen und Zeilenumbrüche (z. B. V-SPACE-Zeilen)
 * Eingefügter Text kommt immer als reiner Text an, damit keine Formate aus Word hereinrutschen.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { cleanHtml, textOf, toHtml } from '@vw/sdk/html';

type Mode = 'full' | 'inline';
interface Tool {
  label: string;
  title: string;
  run: (el: HTMLElement) => void;
  inline?: boolean;
}

const exec = (cmd: string, arg?: string) => document.execCommand(cmd, false, arg);

/** Liste, in der die Auswahl steht (oder null) */
function currentList(root: HTMLElement): HTMLElement | null {
  let n = window.getSelection()?.anchorNode ?? null;
  while (n && n !== root) {
    if (n instanceof HTMLElement && (n.tagName === 'UL' || n.tagName === 'OL')) return n;
    n = n.parentNode;
  }
  return null;
}

/** Checkliste ein/aus: aus einer Aufzählung wird eine Checkliste und zurück */
function toggleChecklist(root: HTMLElement) {
  const list = currentList(root);
  if (list?.tagName === 'UL' && list.classList.contains('todo')) {
    list.classList.remove('todo');
    return;
  }
  if (list && list.tagName === 'UL') {
    list.classList.add('todo');
    return;
  }
  // Neue Liste anlegen. Die Auswahl zeigt danach nicht immer in die Liste (leerer Editor),
  // deshalb die neu entstandene Liste über den Vergleich vorher/nachher finden.
  const before = new Set(root.querySelectorAll('ul'));
  exec('insertUnorderedList');
  const created = [...root.querySelectorAll('ul')].filter((u) => !before.has(u));
  (created.length ? created : [currentList(root)]).forEach((u) => u?.classList.add('todo'));
}

const TOOLS: Tool[] = [
  { label: 'B', title: 'Fett (Strg+B)', run: () => exec('bold'), inline: true },
  { label: 'I', title: 'Kursiv (Strg+I)', run: () => exec('italic'), inline: true },
  { label: 'U', title: 'Unterstrichen (Strg+U)', run: () => exec('underline'), inline: true },
  { label: 'Überschrift', title: 'Überschrift', run: () => exec('formatBlock', 'h2') },
  { label: 'Zwischen', title: 'Zwischenüberschrift', run: () => exec('formatBlock', 'h3') },
  { label: 'Text', title: 'Normaler Absatz', run: () => exec('formatBlock', 'p') },
  { label: '• Liste', title: 'Aufzählung', run: () => exec('insertUnorderedList') },
  { label: '1. Liste', title: 'Nummerierte Liste', run: () => exec('insertOrderedList') },
  { label: '☑ Checkliste', title: 'Checkliste zum Abhaken', run: (el) => toggleChecklist(el) }
];

/** Klick auf das Kästchen einer Checkliste? Dann den Punkt umschalten. */
function toggleDone(e: { target: EventTarget; clientX: number }): boolean {
  const li = (e.target as HTMLElement).closest?.('ul.todo > li') as HTMLElement | null;
  if (!li) return false;
  if (e.clientX - li.getBoundingClientRect().left > 26) return false;
  li.classList.toggle('done');
  return true;
}

/** WYSIWYG-Editor (fett, kursiv, Überschriften, Listen, Checklisten); liefert bereinigtes HTML. */
export function RichText({
  value,
  onChange,
  mode = 'full',
  tools: only,
  placeholder,
  label,
  minHeight,
  autoFocus,
  onKeyDown,
  className
}: {
  value: string;
  onChange: (html: string) => void;
  mode?: Mode;
  /** Nur diese Knöpfe zeigen (Beschriftungen, z. B. ['B', 'I', '• Liste']) */
  tools?: string[];
  placeholder?: string;
  /** Für Screenreader (aria-label) */
  label?: string;
  minHeight?: number;
  autoFocus?: boolean;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const clean = (s: string) => cleanHtml(s, { inline: mode === 'inline' });

  // Wert von außen (Laden, Claude-Entwurf, Verwerfen) übernehmen, eigene Eingaben nicht zurückschreiben
  useEffect(() => {
    if (!ref.current || value === last.current) return;
    // Gleicher Text, nur anders geschrieben (z. B. vom Aufrufer umgewandelt): nicht neu setzen,
    // sonst springt der Cursor an den Anfang
    if (last.current !== null && textOf(toHtml(value)) === textOf(toHtml(last.current))) {
      last.current = value;
      return;
    }
    const html = mode === 'inline' ? clean(value) : toHtml(value);
    ref.current.innerHTML = html;
    last.current = value;
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const emit = () => {
    const html = clean(ref.current?.innerHTML ?? '');
    last.current = html;
    onChange(html);
  };
  const tools = (mode === 'inline' ? TOOLS.filter((t) => t.inline) : TOOLS).filter((t) => !only || only.includes(t.label));
  return (
    // Steht der Editor in einem <label> (Field), würde ein Klick sonst den ersten Knopf der Leiste
    // fokussieren statt den Text. preventDefault auf click verhindert nur diese Weiterleitung.
    <div
      className={`rt-box${mode === 'inline' ? ' rt-inline' : ''}${className ? ' ' + className : ''}`}
      onClick={(e) => e.preventDefault()}
    >
      <div className="rt-tools" role="toolbar" aria-label="Format">
        {tools.map((t) => (
          <button
            key={t.label}
            type="button"
            title={t.title}
            onMouseDown={(e) => {
              e.preventDefault();
              const el = ref.current;
              if (!el) return;
              el.focus();
              t.run(el);
              emit();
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
            ref.current?.focus();
            exec('undo');
            emit();
          }}
        >
          ↶
        </button>
      </div>
      <div
        ref={ref}
        className="rt rt-edit"
        style={minHeight ? { minHeight } : undefined}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline={mode !== 'inline'}
        aria-label={label}
        data-placeholder={placeholder}
        onInput={emit}
        onFocus={() => exec('defaultParagraphSeparator', 'p')}
        onPaste={(e) => {
          e.preventDefault();
          exec('insertText', e.clipboardData.getData('text/plain'));
        }}
        onMouseDown={(e) => {
          if (toggleDone(e)) {
            e.preventDefault();
            emit();
          }
        }}
        onKeyDown={(e) => {
          if (mode === 'inline' && e.key === 'Enter') {
            e.preventDefault();
            exec('insertLineBreak');
          }
          onKeyDown?.(e);
        }}
      />
    </div>
  );
}

/**
 * Gespeicherten Text anzeigen. Alter reiner Text wird in Absätze umgewandelt.
 * Mit `onToggle` lassen sich Checklisten direkt in der Anzeige abhaken.
 */
export function RichView({
  html,
  className,
  onToggle,
  empty
}: {
  html: string;
  className?: string;
  onToggle?: (html: string) => void;
  empty?: string;
}) {
  const out = toHtml(html || '');
  if (!out) return empty ? <p className="muted">{empty}</p> : null;
  return (
    <div
      className={`rt${onToggle ? ' rt-check' : ''}${className ? ' ' + className : ''}`}
      dangerouslySetInnerHTML={{ __html: out }}
      onClick={
        onToggle
          ? (e) => {
              const root = e.currentTarget;
              if (!toggleDone(e)) return;
              e.stopPropagation();
              onToggle(cleanHtml(root.innerHTML));
            }
          : undefined
      }
    />
  );
}
