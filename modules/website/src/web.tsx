/**
 * Website – Oberfläche. Zwei Ansichten auf dieselben Daten:
 *   /            Sitemap (Builder)        /<seite>/<block> wählt aus
 *   /texte/…     Textansicht
 *
 * Die Daten werden alle 15 Sekunden auf Änderungen geprüft (nur der Stand, nicht alles).
 * Solange jemand hier tippt oder zieht, wird nicht nachgeladen.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { defineWebModule, type ModuleViewProps } from '@vw/sdk/web';
import { allows } from '@vw/sdk/shared';
import { Button, Empty, ErrorNote, Modal, Spinner, Tabs, fmtDate, useAction, useDialog, useLoad, usePresence } from '@vw/ui';
import { SitemapView } from './sitemap';
import { TextsView } from './texts';
import type { Site } from './types';
import './website.css';

/** So oft holt die Oberfläche Änderungen anderer. */
export const POLL_MS = 15_000;

function WebsiteView({ api, level, principal, subpath, navigate, aiEnabled, toast, presence }: ModuleViewProps) {
  const site = useLoad(() => api.get<Site>('/site'));
  const parts = subpath.split('/').filter(Boolean);
  const mode: 'map' | 'texts' = parts[0] === 'texte' ? 'texts' : 'map';
  const rest = mode === 'texts' ? parts.slice(1) : parts;
  const sel = { page: rest[0] ?? null, block: rest[1] ?? null };
  const manage = allows(level, 'manage');
  const canWrite = allows(level, 'edit');
  const staff = principal.kind === 'user';
  const [trash, setTrash] = useState(false);
  const [blueprint, setBlueprint] = useState(false);

  // Offene Editoren: solange etwas ungespeichert ist, nicht automatisch nachladen
  const dirty = useRef(new Set<string>());
  const [anyDirty, setAnyDirty] = useState(false);
  const onDirty = useCallback((id: string, d: boolean) => {
    if (d) dirty.current.add(id);
    else dirty.current.delete(id);
    setAnyDirty(dirty.current.size > 0);
  }, []);

  const reload = useCallback(async () => {
    const s = await api.get<Site>('/site');
    site.setData(s);
  }, [api, site.setData]); // eslint-disable-line react-hooks/exhaustive-deps

  const rev = site.data?.rev;
  useEffect(() => {
    if (!rev) return;
    const id = setInterval(async () => {
      if (document.hidden || dirty.current.size || document.querySelector('.ws-dragging')) return;
      try {
        const r = await api.get<{ rev: string }>('/rev');
        if (r.rev !== rev) await reload();
      } catch {
        /* nächster Versuch */
      }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [rev, api, reload]);

  const viewers = usePresence(presence, mode === 'texts' && sel.page ? `page:${sel.page}` : 'site:main', anyDirty);

  const ops = useCallback(
    async (list: Record<string, unknown>[], msg?: string) => {
      try {
        const s = await api.post<Site>('/ops', { ops: list });
        site.setData(s);
        if (msg) toast(msg);
        return s;
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Nicht gespeichert');
        await reload().catch(() => undefined);
        return null;
      }
    },
    [api, toast, reload]
  ); // eslint-disable-line react-hooks/exhaustive-deps

  const uploadBg = async (f: File) => {
    try {
      site.setData(await api.upload<Site>('/backgrounds', [f]));
      toast('Hintergrundbild gesetzt');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Hochladen fehlgeschlagen');
    }
  };

  const go = (m: 'map' | 'texts', page?: string | null, block?: string | null) =>
    navigate([m === 'texts' ? 'texte' : '', page ?? '', page && block ? block : ''].filter(Boolean).join('/'));

  const print = () => {
    const f = document.createElement('iframe');
    f.className = 'ws-print';
    f.src = api.url('/export?format=html');
    f.onload = () => {
      f.contentWindow?.focus();
      f.contentWindow?.print();
      setTimeout(() => f.remove(), 60_000);
    };
    document.body.appendChild(f);
  };

  if (site.loading && !site.data) return <Spinner />;
  if (!site.data) return <ErrorNote error={site.error} />;
  const s = site.data;
  const blank = s.pages.length === 1 && s.blocks.length === 0;

  return (
    <div className={`stack ws-module${mode === 'map' ? ' full-bleed' : ''}`}>
      <div className="row-between">
        <Tabs
          value={mode}
          onChange={(m) => go(m, sel.page, sel.block)}
          items={[
            { id: 'map', label: 'Sitemap' },
            { id: 'texts', label: 'Texte' }
          ]}
        />
        <div className="row">
          <span className="small muted">Export:</span>
          <a className="btn btn-ghost" href={api.url('/export?format=doc')} download>
            Word
          </a>
          <button type="button" className="btn btn-ghost" onClick={print}>
            PDF
          </button>
          <a className="btn btn-ghost" href={api.url('/export?format=md')} download>
            Markdown
          </a>
          {manage && blank && <Button onClick={() => setBlueprint(true)}>Struktur übernehmen</Button>}
          {manage && (
            <Button variant="ghost" onClick={() => setTrash(true)}>
              Papierkorb
            </Button>
          )}
        </div>
      </div>
      {mode === 'map' ? (
        <SitemapView
          site={s}
          api={api}
          manage={manage}
          canWrite={canWrite}
          staff={staff}
          principalId={principal.id}
          aiEnabled={aiEnabled}
          toast={toast}
          sel={sel}
          select={(page, block) => go('map', page, block)}
          ops={ops}
          reload={reload}
          viewers={viewers}
          onDirty={onDirty}
          openTexts={(page, block) => go('texts', page, block)}
          uploadBg={uploadBg}
        />
      ) : (
        <TextsView
          site={s}
          api={api}
          pageId={sel.page}
          blockId={sel.block}
          canWrite={canWrite}
          manage={manage}
          staff={staff}
          principalId={principal.id}
          aiEnabled={aiEnabled}
          toast={toast}
          reload={reload}
          open={(page, block) => go('texts', page, block)}
          showInMap={(page, block) => go('map', page, block)}
          viewers={viewers}
          onDirty={onDirty}
        />
      )}
      {trash && <TrashModal api={api} ops={ops} onClose={() => setTrash(false)} />}
      {blueprint && (
        <BlueprintModal
          api={api}
          onDone={(next) => {
            site.setData(next);
            setBlueprint(false);
            toast('Struktur übernommen');
          }}
          onClose={() => setBlueprint(false)}
        />
      )}
    </div>
  );
}

interface Trash {
  pages: { id: string; title: string; deletedAt: string; blocks: number; texts: number }[];
  blocks: { id: string; label: string; pageTitle: string; deletedAt: string; hasText: boolean }[];
}

function TrashModal({
  api,
  ops,
  onClose
}: {
  api: ModuleViewProps['api'];
  ops: (l: Record<string, unknown>[], m?: string) => Promise<Site | null>;
  onClose: () => void;
}) {
  const t = useLoad(() => api.get<Trash>('/trash'));
  const restore = async (op: string, id: string) => {
    if (await ops([{ op, id }], 'Wiederhergestellt')) await t.reload();
  };
  return (
    <Modal title="Papierkorb" onClose={onClose} wide>
      <p className="muted small">Gelöschte Seiten und Blöcke bleiben 30 Tage hier, mit Texten, Anhängen und Verlauf.</p>
      {t.loading && !t.data ? (
        <Spinner />
      ) : !t.data?.pages.length && !t.data?.blocks.length ? (
        <Empty title="Der Papierkorb ist leer." />
      ) : (
        <div className="list">
          {t.data?.pages.map((p) => (
            <div key={p.id} className="list-item">
              <div className="grow">
                <b>Seite: {p.title}</b>
                <div className="small muted">
                  gelöscht {fmtDate(p.deletedAt)} · {p.blocks} Blöcke, {p.texts} mit Text
                </div>
              </div>
              <Button onClick={() => restore('page.restore', p.id)}>Wiederherstellen</Button>
            </div>
          ))}
          {t.data?.blocks.map((b) => (
            <div key={b.id} className="list-item">
              <div className="grow">
                <b>Block: {b.label}</b>
                <div className="small muted">
                  auf „{b.pageTitle}“ · gelöscht {fmtDate(b.deletedAt)}
                  {b.hasText ? ' · mit Text' : ''}
                </div>
              </div>
              <Button onClick={() => restore('block.restore', b.id)}>Wiederherstellen</Button>
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={t.error} />
    </Modal>
  );
}

function BlueprintModal({ api, onDone, onClose }: { api: ModuleViewProps['api']; onDone: (s: Site) => void; onClose: () => void }) {
  const list = useLoad(() => api.get<{ id: string; name: string; client: string }[]>('/blueprints'));
  const dialog = useDialog();
  const copy = useAction(async (id: string, name: string) => {
    if (
      !(await dialog.confirm(`Seiten und Blöcke aus „${name}“ übernehmen?`, {
        ok: 'Übernehmen',
        detail: <p>Übernommen werden nur Struktur, Namen, Farben und Hintergrund. Texte und Anhänge bleiben im anderen Projekt.</p>
      }))
    )
      return;
    onDone(await api.post<Site>('/copy-structure', { fromProjectId: id }));
  });
  return (
    <Modal title="Struktur aus einem anderen Projekt übernehmen" onClose={onClose}>
      {list.loading && !list.data ? (
        <Spinner />
      ) : !list.data?.length ? (
        <Empty title="Kein anderes Projekt mit Website." />
      ) : (
        <div className="list">
          {list.data.map((p) => (
            <div key={p.id} className="list-item">
              <div className="grow">
                <b>{p.name}</b>
                {p.client && <div className="small muted">{p.client}</div>}
              </div>
              <Button busy={copy.busy} onClick={() => copy.run(p.id, p.name)}>
                Übernehmen
              </Button>
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={list.error || copy.error} />
    </Modal>
  );
}

export default defineWebModule({ id: 'website', name: 'Website', icon: 'sitemap', View: WebsiteView });
