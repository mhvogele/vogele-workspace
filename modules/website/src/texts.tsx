/**
 * Textansicht: links alle Seiten als Baum, rechts die Blöcke der gewählten Seite
 * untereinander, jeder mit eigenem Editor. Dieselben Daten wie in der Sitemap.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ModuleViewProps } from '@vw/sdk/web';
import { Empty, Input, PresenceBar, type Viewer } from '@vw/ui';
import { BlockEditor } from './editor';
import { textOf } from './html';
import { DEFAULT_BLOCK, blocksOf, crumbs, ordered, type Site } from './types';

interface Props {
  site: Site;
  api: ModuleViewProps['api'];
  pageId: string | null;
  blockId: string | null;
  canWrite: boolean;
  manage: boolean;
  staff: boolean;
  principalId: string;
  aiEnabled: boolean;
  toast: (m: string) => void;
  reload: () => Promise<void>;
  open: (page: string, block?: string) => void;
  showInMap: (page: string, block?: string) => void;
  viewers: Viewer[];
  onDirty: (id: string, dirty: boolean) => void;
}

/** Texte-Ansicht: Seitenbaum links, Blöcke der Seite mit Editor rechts. */
export function TextsView(p: Props) {
  const { site } = p;
  const [q, setQ] = useState('');
  const tree = useMemo(() => ordered(site.pages), [site.pages]);
  const page = site.pages.find((x) => x.id === p.pageId) ?? tree[0]?.page ?? null;
  const blocks = page ? blocksOf(site, page.id) : [];
  const scrolled = useRef<string | null>(null);

  // Zum gewählten Block springen
  useEffect(() => {
    if (!p.blockId || scrolled.current === p.blockId) return;
    scrolled.current = p.blockId;
    document.getElementById(`ws-b-${p.blockId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [p.blockId, page?.id]);

  const needle = q.trim().toLowerCase();
  const hit = (pid: string) =>
    !needle ||
    site.pages
      .find((x) => x.id === pid)!
      .title.toLowerCase()
      .includes(needle) ||
    blocksOf(site, pid).some((b) => `${b.label} ${textOf(b.html)}`.toLowerCase().includes(needle));

  return (
    <div className="ws-texts">
      <aside className="ws-tree" aria-label="Seiten">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen …" aria-label="Seiten und Texte durchsuchen" />
        <nav>
          {tree
            .filter(({ page: x }) => hit(x.id))
            .map(({ page: x, depth }, i, arr) => {
              const bl = blocksOf(site, x.id);
              const open = bl.filter((b) => b.open).length;
              const firstFooter = x.section === 'footer' && (i === 0 || arr[i - 1].page.section !== 'footer');
              return (
                <div key={x.id}>
                  {firstFooter && <p className="label ws-treehead">Legal / Rechtliches</p>}
                  <button
                    type="button"
                    className={`ws-node${page?.id === x.id ? ' sel' : ''}`}
                    style={{ paddingLeft: 10 + Math.min(depth, 6) * 14 }}
                    onClick={() => p.open(x.id)}
                  >
                    <span className="grow">{x.title}</span>
                    {open > 0 && <i title="Offene Fragen">{open}</i>}
                    <small>
                      {bl.filter((b) => !b.empty).length}/{bl.length}
                    </small>
                  </button>
                </div>
              );
            })}
        </nav>
      </aside>
      <section className="ws-page">
        {!page ? (
          <Empty title="Noch keine Seiten" />
        ) : (
          <>
            <div className="row-between">
              <div>
                <p className="ws-crumb">
                  {[...(page.section === 'footer' ? ['Legal'] : []), ...crumbs(page, site.pages).map((c) => c.title)].join(' › ')}
                </p>
                <h2 className="ws-ptitle">{page.title}</h2>
              </div>
              <button type="button" className="btn btn-ghost" onClick={() => p.showInMap(page.id)}>
                In der Sitemap zeigen
              </button>
            </div>
            <PresenceBar viewers={p.viewers} />
            {!blocks.length && (
              <Empty title="Diese Seite hat noch keine Blöcke.">
                {p.manage ? 'Blöcke legen Sie in der Sitemap an.' : 'VOGELE legt die Blöcke an.'}
              </Empty>
            )}
            {blocks.map((b) => (
              <article
                key={b.id}
                id={`ws-b-${b.id}`}
                className={`ws-blockcard${p.blockId === b.id ? ' sel' : ''}`}
                style={{ borderLeftColor: b.color || DEFAULT_BLOCK }}
              >
                <header className="row-between">
                  <h3>{b.label}</h3>
                  <button type="button" className="btn btn-ghost" onClick={() => p.showInMap(page.id, b.id)}>
                    Sitemap
                  </button>
                </header>
                <BlockEditor
                  block={b}
                  api={p.api}
                  editable={p.canWrite}
                  staff={p.staff}
                  principalId={p.principalId}
                  aiEnabled={p.aiEnabled && p.manage}
                  toast={p.toast}
                  onChanged={p.reload}
                  onDirty={p.onDirty}
                />
              </article>
            ))}
          </>
        )}
      </section>
    </div>
  );
}
