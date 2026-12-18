/**
 * Eigene Dialoge statt `confirm()`/`prompt()` des Browsers.
 * Einmal `<DialogProvider>` um die App legen, dann in Komponenten:
 *   const dialog = useDialog();
 *   if (await dialog.confirm('Notiz löschen?', { danger: true })) …
 *   const note = await dialog.prompt('Notiz zur Version', { optional: true });
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Field, Input, Modal } from './index';

/** Optionen für eine Rückfrage. */
export interface ConfirmOptions {
  title?: string;
  ok?: string;
  cancel?: string;
  danger?: boolean;
  detail?: ReactNode;
}
/** Optionen für eine Eingabe im Dialog. */
export interface PromptOptions {
  title?: string;
  ok?: string;
  label?: string;
  initial?: string;
  optional?: boolean;
  multiline?: boolean;
}

/** Eigene Dialoge statt der Browser-Dialoge: Rückfrage, Eingabe, Hinweis. */
export interface Dialogs {
  /** Ja/Nein-Frage. Ergebnis `true` bei Bestätigung. */
  confirm(question: string, opts?: ConfirmOptions): Promise<boolean>;
  /** Texteingabe. Ergebnis `null` bei Abbruch. */
  prompt(question: string, opts?: PromptOptions): Promise<string | null>;
}

type Pending =
  | { kind: 'confirm'; question: string; opts: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: 'prompt'; question: string; opts: PromptOptions; resolve: (v: string | null) => void };

const Ctx = createContext<Dialogs | null>(null);

/** Stellt die Dialoge bereit; einmal um die App legen. */
export function DialogProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const api: Dialogs = {
    confirm: useCallback(
      (question, opts = {}) => new Promise<boolean>((resolve) => setPending({ kind: 'confirm', question, opts, resolve })),
      []
    ),
    prompt: useCallback(
      (question, opts = {}) => new Promise<string | null>((resolve) => setPending({ kind: 'prompt', question, opts, resolve })),
      []
    )
  };
  const close = (value: unknown) => {
    if (!pending) return;
    (pending.resolve as (v: unknown) => void)(value);
    setPending(null);
  };
  return (
    <Ctx.Provider value={api}>
      {children}
      {pending?.kind === 'confirm' && <ConfirmBox p={pending} onDone={close} />}
      {pending?.kind === 'prompt' && <PromptBox p={pending} onDone={close} />}
    </Ctx.Provider>
  );
}

function ConfirmBox({ p, onDone }: { p: Extract<Pending, { kind: 'confirm' }>; onDone: (v: boolean) => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => ok.current?.focus(), []);
  return (
    <Modal title={p.opts.title ?? 'Bitte bestätigen'} onClose={() => onDone(false)}>
      <div className="stack">
        <p>{p.question}</p>
        {p.opts.detail}
        <div className="row end">
          <Button variant="ghost" onClick={() => onDone(false)}>
            {p.opts.cancel ?? 'Abbrechen'}
          </Button>
          <Button ref={ok} variant={p.opts.danger ? 'danger' : 'primary'} onClick={() => onDone(true)}>
            {p.opts.ok ?? (p.opts.danger ? 'Löschen' : 'OK')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function PromptBox({ p, onDone }: { p: Extract<Pending, { kind: 'prompt' }>; onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(p.opts.initial ?? '');
  const can = p.opts.optional || value.trim().length > 0;
  return (
    <Modal title={p.opts.title ?? p.question} onClose={() => onDone(null)}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (can) onDone(value);
        }}
      >
        <Field label={p.opts.label ?? p.question}>
          {p.opts.multiline ? (
            <textarea className="input" rows={4} autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
          ) : (
            <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
          )}
        </Field>
        <div className="row end">
          <Button type="button" variant="ghost" onClick={() => onDone(null)}>
            Abbrechen
          </Button>
          <Button type="submit" variant="primary" disabled={!can}>
            {p.opts.ok ?? 'OK'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Dialoge in einer Komponente benutzen. Ohne Provider fällt es auf die Browser-Dialoge zurück. */
export function useDialog(): Dialogs {
  return (
    useContext(Ctx) ?? {
      confirm: async (q) => window.confirm(q),
      prompt: async (q, o) => window.prompt(q, o?.initial ?? '')
    }
  );
}

/**
 * Zeigt bei einem Speicherkonflikt (409 „stale“) einen Knopf zum Neuladen.
 * `onReload` lädt den neuesten Stand und setzt den Editor zurück.
 */
export function ConflictHint({ error, onReload }: { error: unknown; onReload: () => Promise<void> | void }) {
  const dialog = useDialog();
  if ((error as { code?: string } | null)?.code !== 'stale') return null;
  return (
    <div>
      <Button
        onClick={async () => {
          if (await dialog.confirm('Neuesten Stand laden? Ihre ungespeicherten Änderungen gehen dabei verloren.', { ok: 'Neu laden' }))
            await onReload();
        }}
      >
        Neuesten Stand laden
      </Button>
    </div>
  );
}
