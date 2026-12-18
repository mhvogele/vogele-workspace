/**
 * Sitemap-Builder: Seiten als Karten im Baum, Blöcke als farbige Streifen.
 *
 * VOGELE (manage) ordnet per Drag & Drop um, legt Seiten und Blöcke an (auch über die
 * „+“-Griffe an den Karten), vergibt Farben und wählt den Hintergrund. Alle anderen sehen
 * die Sitemap und können in der Seitenleiste Texte und Anhänge zu den Blöcken hinterlegen.
 *
 * Aufbau: Die Karten liegen absolut in einer „Welt“, die per CSS-Transform verschoben und
 * gezoomt wird. Die Kartenhöhen werden nach dem Rendern gemessen; daraus entsteht das
 * Baum-Layout (Kinder mittig unter den Eltern, Legal-Seiten unter einem Band).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ModuleViewProps } from '@vw/sdk/web';
import { Button, Input, useDialog, type Viewer } from '@vw/ui';
import { BlockEditor } from './editor';
import {
  BGPAL,
  DEFAULT_BLOCK,
  PAL,
  blocksOf,
  childrenOf,
  crumbs,
  homeOf,
  inkOn,
  lum,
  sortPages,
  type Block,
  type Page,
  type Site
} from './types';

/** Kartenbreite und Abstände der Sitemap in Pixeln. */
export const W = 264,
  GX = 44,
  GY = 84;
const TF_KEY = 'vw-website-view',
  COMPACT_KEY = 'vw-website-compact';

type Tf = { k: number; x: number; y: number };
type Pos = Record<string, { x: number; y: number; h: number }>;
type DragTarget =
  | {
      kind: 'page';
      parentId: string | null;
      section: 'main' | 'footer';
      index: number;
      into?: string;
      at?: string;
      side?: 'before' | 'after';
      band?: boolean;
    }
  | { kind: 'block'; pageId: string; index: number; into?: string; at?: string; side?: 'before' | 'after' };

/** Schickt Strukturänderungen an den Server und liefert den neuen Stand. */
export type Ops = (ops: Record<string, unknown>[], msg?: string) => Promise<Site | null>;

interface Props {
  site: Site;
  api: ModuleViewProps['api'];
  manage: boolean;
  canWrite: boolean;
  staff: boolean;
  principalId: string;
  aiEnabled: boolean;
  toast: (m: string) => void;
  sel: { page: string | null; block: string | null };
  select: (page: string | null, block?: string | null) => void;
  ops: Ops;
  reload: () => Promise<void>;
  viewers: Viewer[];
  onDirty: (id: string, dirty: boolean) => void;
  openTexts: (page: string, block?: string) => void;
  uploadBg: (f: File) => Promise<void>;
  toolbarExtra?: ReactNode;
}

/** Geschätzte Kartenhöhe, bis gemessen ist */
const guessH = (n: number, compact: boolean) => (compact ? 54 : 54 + 24 + n * 47 + 50);

/** Baum-Layout: Startseite als Wurzel, Legal-Seiten unter dem Band */
export function layout(pages: Page[], H: Record<string, number>) {
  const pos: Pos = {};
  const edges: [string, string][] = [];
  const widths = new Map<string, number>();
  const width = (p: Page, d = 0): number => {
    const known = widths.get(p.id);
    if (known !== undefined) return known;
    const c = d > 60 ? [] : childrenOf(p, pages);
    const w = Math.max(W, c.reduce((a, x) => a + width(x, d + 1), 0) + GX * Math.max(0, c.length - 1));
    widths.set(p.id, w);
    return w;
  };
  const place = (p: Page, left: number, top: number, d = 0) => {
    const w = width(p);
    pos[p.id] = { x: left + (w - W) / 2, y: top, h: H[p.id] ?? 60 };
    const c = d > 60 ? [] : childrenOf(p, pages);
    const cw = c.reduce((a, x) => a + width(x), 0) + GX * Math.max(0, c.length - 1);
    let cx = left + (w - cw) / 2;
    for (const x of c) {
      edges.push([p.id, x.id]);
      place(x, cx, top + pos[p.id].h + GY, d + 1);
      cx += width(x) + GX;
    }
  };
  const home = homeOf(pages);
  let mainW = 0;
  if (home) {
    mainW = width(home);
    place(home, 0, 0);
  }
  let maxY = 0;
  for (const id in pos) maxY = Math.max(maxY, pos[id].y + pos[id].h);
  const feet = sortPages(pages.filter((p) => p.section === 'footer' && !p.parentId));
  const fw = feet.reduce((a, x) => a + width(x), 0) + GX * Math.max(0, feet.length - 1);
  const bandY = maxY + 90,
    fy = bandY + 56;
  let fx = Math.max(0, (mainW - fw) / 2);
  for (const p of feet) {
    place(p, fx, fy);
    fx += width(p) + GX;
  }
  let maxX = Math.max(mainW, fx, W * 2);
  for (const p of pages)
    if (!pos[p.id]) {
      pos[p.id] = { x: maxX + GX, y: 0, h: H[p.id] ?? 60 };
      maxX += W + GX;
    }
  let endY = bandY + 56;
  for (const id in pos) {
    endY = Math.max(endY, pos[id].y + pos[id].h);
    maxX = Math.max(maxX, pos[id].x + W);
  }
  return { pos, edges, bandY, w: maxX, h: endY };
}

const readJson = <T,>(store: Storage, key: string): T | null => {
  try {
    return JSON.parse(store.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};

/** Sitemap-Builder: Seiten als Karten im Baum, Blöcke, Farben, Hintergrund, Zoom. */
export function SitemapView(props: Props) {
  const { site, manage, sel, select, ops, viewers } = props;
  const dialog = useDialog();
  const rootRef = useRef<HTMLDivElement>(null);
  const vpRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const [compact, setCompact] = useState(() => localStorage.getItem(COMPACT_KEY) === '1');
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [pop, setPop] = useState(false);
  const [height, setHeight] = useState(600);
  const tf = useRef<Tf | null>(readJson<Tf>(sessionStorage, `${TF_KEY}`));
  const [zoomLabel, setZoomLabel] = useState(100);
  const pendingCenter = useRef<string | null>(sel.page);
  /** Gerade angelegt: Name gleich zum Überschreiben markieren */
  const fresh = useRef<string | null>(null);

  const pages = site.pages;
  const H = useMemo(() => {
    const out: Record<string, number> = {};
    for (const p of pages) out[p.id] = heights[p.id] ?? guessH(blocksOf(site, p.id).length, compact);
    return out;
  }, [pages, heights, site, compact]);
  const L = useMemo(() => layout(pages, H), [pages, H]);
  const Lref = useRef(L);
  Lref.current = L;

  // Höhe des Arbeitsbereichs: bis zum unteren Fensterrand
  useLayoutEffect(() => {
    const fit = () => {
      const top = rootRef.current?.getBoundingClientRect().top ?? 0;
      setHeight(Math.max(420, window.innerHeight - top - 16));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  // Kartenhöhen messen; ändern sie sich, wird das Layout neu berechnet. Läuft bewusst nach jedem
  // Rendern (Texte, Schriftgröße, Kompaktmodus ändern Höhen) und setzt den Zustand nur bei Änderung.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const m: Record<string, number> = {};
    let changed = false;
    for (const p of pages) {
      const el = cardRefs.current.get(p.id);
      if (!el) continue;
      m[p.id] = el.offsetHeight;
      if (heights[p.id] !== m[p.id]) changed = true;
    }
    if (changed) setHeights(m);
  });

  // ---- Zoom und Verschieben --------------------------------------------------------
  const vpSize = useCallback(() => {
    const r = vpRef.current?.getBoundingClientRect();
    const side = rootRef.current?.querySelector<HTMLElement>('.ws-side');
    return { w: (r?.width ?? 800) - (side ? side.offsetWidth : 0), h: r?.height ?? 600 };
  }, []);
  const applyTf = useCallback(() => {
    const t = tf.current;
    if (!t || !worldRef.current) return;
    worldRef.current.style.transform = `translate(${Math.round(t.x)}px,${Math.round(t.y)}px) scale(${t.k})`;
    setZoomLabel(Math.round(t.k * 100));
    clearTimeout((applyTf as any).t);
    (applyTf as any).t = setTimeout(() => sessionStorage.setItem(TF_KEY, JSON.stringify(t)), 300);
  }, []);
  const fit = useCallback(() => {
    const v = vpSize(),
      pad = 60,
      l = Lref.current;
    const k = Math.max(0.15, Math.min(1, (v.w - pad * 2) / Math.max(1, l.w), (v.h - pad * 2 - 60) / Math.max(1, l.h)));
    tf.current = { k, x: (v.w - l.w * k) / 2, y: pad };
    applyTf();
  }, [applyTf, vpSize]);
  const centerOn = useCallback(
    (id: string) => {
      const p = Lref.current.pos[id];
      if (!p) return;
      const v = vpSize(),
        k = Math.max(tf.current?.k ?? 0.8, 0.5);
      tf.current = { k, x: v.w / 2 - (p.x + W / 2) * k, y: Math.min(v.h * 0.3, v.h / 2 - (p.h * k) / 2) - p.y * k };
      applyTf();
    },
    [applyTf, vpSize]
  );
  const zoomAt = useCallback(
    (f: number, cx: number, cy: number) => {
      const t = tf.current;
      if (!t) return;
      const k = Math.max(0.12, Math.min(2.5, t.k * f));
      tf.current = { k, x: cx - (cx - t.x) * (k / t.k), y: cy - (cy - t.y) * (k / t.k) };
      applyTf();
    },
    [applyTf]
  );

  useLayoutEffect(() => {
    if (!tf.current) fit();
    else applyTf();
    if (pendingCenter.current && L.pos[pendingCenter.current]) {
      centerOn(pendingCenter.current);
      pendingCenter.current = null;
    }
  }, [L, fit, applyTf, centerOn]);

  // Mausrad: verschieben, mit Strg zoomen (nicht passiv, damit die Seite nicht mitscrollt)
  useEffect(() => {
    const vp = vpRef.current;
    if (!vp) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.ws-side,.ws-pop')) return;
      e.preventDefault();
      const r = vp.getBoundingClientRect(),
        t = tf.current;
      if (!t) return;
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
      else {
        tf.current = { ...t, x: t.x - (e.shiftKey ? e.deltaY : e.deltaX), y: t.y - (e.shiftKey ? 0 : e.deltaY) };
        applyTf();
      }
    };
    vp.addEventListener('wheel', wheel, { passive: false });
    return () => vp.removeEventListener('wheel', wheel);
  }, [zoomAt, applyTf]);

  // ---- Ziehen (nur VOGELE) und Verschieben der Ansicht -------------------------------
  const drag = useRef<null | {
    kind: 'page' | 'block';
    id: string;
    el: HTMLElement;
    sx: number;
    sy: number;
    started: boolean;
    ghost?: HTMLElement;
    ox: number;
    oy: number;
    target: DragTarget | null;
  }>(null);
  const pan = useRef<null | { sx: number; sy: number; ox: number; oy: number; moved: boolean }>(null);
  const suppressClick = useRef(0);
  const [indicator, setIndicator] = useState<null | { style: CSSProperties } | { dropin: string }>(null);

  const descendants = useCallback(
    (id: string) => {
      const out = [id];
      for (let i = 0; i < out.length; i++) for (const p of pages) if (p.parentId === out[i]) out.push(p.id);
      return out;
    },
    [pages]
  );

  const findTarget = useCallback(
    (e: PointerEvent): DragTarget | null => {
      const d = drag.current!;
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      if (!el) return null;
      if (d.kind === 'page') {
        if (el.closest('.ws-band')) return { kind: 'page', parentId: null, section: 'footer', index: 9999, band: true };
        const pc = el.closest<HTMLElement>('.ws-pc');
        if (!pc) return null;
        const tp = pages.find((p) => p.id === pc.dataset.page);
        if (!tp || descendants(d.id).includes(tp.id)) return null;
        const r = pc.getBoundingClientRect(),
          fx = (e.clientX - r.left) / r.width;
        if (tp.home) return { kind: 'page', parentId: null, section: 'main', index: 9999, into: tp.id };
        const sib = (
          tp.parentId
            ? childrenOf(
                pages.find((p) => p.id === tp.parentId)!,
                pages
              )
            : sortPages(pages.filter((p) => !p.parentId && p.section === tp.section && !p.home))
        ).filter((p) => p.id !== d.id);
        const i = sib.indexOf(tp);
        if (fx < 0.25) return { kind: 'page', parentId: tp.parentId, section: tp.section, index: i, side: 'before', at: tp.id };
        if (fx > 0.75) return { kind: 'page', parentId: tp.parentId, section: tp.section, index: i + 1, side: 'after', at: tp.id };
        return { kind: 'page', parentId: tp.id, section: tp.section, index: 9999, into: tp.id };
      }
      const bk = el.closest<HTMLElement>('.ws-bk'),
        pc = el.closest<HTMLElement>('.ws-pc');
      if (!pc) return null;
      const pageId = pc.dataset.page!;
      const list = blocksOf(site, pageId).filter((b) => b.id !== d.id);
      if (bk && bk.dataset.blk !== d.id) {
        const r = bk.getBoundingClientRect(),
          before = e.clientY < r.top + r.height / 2;
        return {
          kind: 'block',
          pageId,
          index: list.findIndex((b) => b.id === bk.dataset.blk) + (before ? 0 : 1),
          at: bk.dataset.blk,
          side: before ? 'before' : 'after'
        };
      }
      if (bk) return null;
      return { kind: 'block', pageId, index: list.length, into: pageId };
    },
    [pages, site, descendants]
  );

  const showIndicator = useCallback((t: DragTarget | null) => {
    if (!t) return setIndicator(null);
    if (t.kind === 'page' && t.band) return setIndicator({ dropin: 'band' });
    if (t.into && !t.at) return setIndicator({ dropin: t.into });
    const pos = Lref.current.pos;
    if (t.kind === 'page' && t.at) {
      const p = pos[t.at];
      if (!p) return setIndicator(null);
      return setIndicator({
        style: { left: t.side === 'before' ? p.x - GX / 2 - 2 : p.x + W + GX / 2 - 2, top: p.y, width: 4, height: p.h }
      });
    }
    if (t.kind === 'block' && t.at) {
      const bk = worldRef.current?.querySelector<HTMLElement>(`.ws-bk[data-blk="${CSS.escape(t.at)}"]`);
      if (!bk) return setIndicator(null);
      const pc = bk.closest<HTMLElement>('.ws-pc')!,
        p = pos[pc.dataset.page!];
      const y = p.y + bk.offsetTop + (t.side === 'before' ? -4 : bk.offsetHeight + 1);
      return setIndicator({ style: { left: p.x + 6, top: y, width: W - 12, height: 3 } });
    }
    setIndicator(null);
  }, []);

  const endDrag = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    d.ghost?.remove();
    d.el.classList.remove('ws-dragsrc');
    rootRef.current?.classList.remove('ws-dragging');
    setIndicator(null);
    drag.current = null;
  }, []);

  const drop = useCallback(
    (d: NonNullable<typeof drag.current>, t: DragTarget) => {
      if (d.kind === 'page' && t.kind === 'page') {
        const p = pages.find((x) => x.id === d.id)!;
        void ops([{ op: 'page.move', id: d.id, parentId: t.parentId, section: t.section, index: t.index }], `„${p.title}“ verschoben`);
      } else if (d.kind === 'block' && t.kind === 'block') {
        const cur = site.blocks.find((b) => b.id === d.id);
        if (cur && cur.pageId === t.pageId && blocksOf(site, t.pageId).findIndex((b) => b.id === d.id) === t.index) return;
        select(t.pageId, d.id);
        void ops([{ op: 'block.move', id: d.id, pageId: t.pageId, index: t.index }], 'Block verschoben');
      }
    },
    [pages, site, ops, select]
  );

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = pan.current,
        t = tf.current;
      if (p && t) {
        const dx = e.clientX - p.sx,
          dy = e.clientY - p.sy;
        if (Math.abs(dx) + Math.abs(dy) > 4) p.moved = true;
        tf.current = { ...t, x: p.ox + dx, y: p.oy + dy };
        applyTf();
        return;
      }
      const d = drag.current;
      if (!d || !t || !rootRef.current) return;
      if (!d.started) {
        if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return;
        d.started = true;
        const r = d.el.getBoundingClientRect();
        const gh = d.el.cloneNode(true) as HTMLElement;
        gh.classList.add('ws-ghost');
        gh.style.width = `${d.el.offsetWidth}px`;
        gh.style.left = '0';
        gh.style.top = '0';
        gh.style.transform = `scale(${t.k})`;
        rootRef.current.appendChild(gh);
        d.ghost = gh;
        d.ox = e.clientX - r.left;
        d.oy = e.clientY - r.top;
        d.el.classList.add('ws-dragsrc');
        rootRef.current.classList.add('ws-dragging');
      }
      const mr = rootRef.current.getBoundingClientRect();
      d.ghost!.style.left = `${e.clientX - mr.left - d.ox}px`;
      d.ghost!.style.top = `${e.clientY - mr.top - d.oy}px`;
      d.target = findTarget(e);
      showIndicator(d.target);
      // Am Rand automatisch mitscrollen
      const v = vpRef.current!.getBoundingClientRect(),
        edge = 40;
      const ax = e.clientX < v.left + edge ? 14 : e.clientX > v.right - edge ? -14 : 0,
        ay = e.clientY < v.top + edge ? 14 : e.clientY > v.bottom - edge ? -14 : 0;
      if (ax || ay) {
        tf.current = { ...t, x: t.x + ax, y: t.y + ay };
        applyTf();
      }
    };
    const up = (e: PointerEvent) => {
      const p = pan.current;
      if (p) {
        pan.current = null;
        vpRef.current?.classList.remove('ws-panning');
        if (!p.moved && !(e.target as HTMLElement).closest?.('.ws-pc,.ws-bar,.ws-side,.ws-pop,.ws-band')) select(null);
        return;
      }
      const d = drag.current;
      if (!d) return;
      const started = d.started,
        target = d.target;
      endDrag();
      if (!started) return;
      suppressClick.current = Date.now();
      if (target) drop(d, target);
    };
    const cancel = () => {
      endDrag();
      pan.current = null;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (drag.current) {
        endDrag();
        return;
      }
      if (pop) {
        setPop(false);
        return;
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
  }, [applyTf, findTarget, showIndicator, endDrag, drop, select, pop]);

  const onPointerDown = (e: React.PointerEvent) => {
    const el = e.target as HTMLElement;
    if (e.button !== 0 || el.closest('button,input,a,textarea,select,[contenteditable]')) return;
    if (el.closest('.ws-side,.ws-pop,.ws-bar')) return;
    const bk = el.closest<HTMLElement>('.ws-bk'),
      pch = el.closest<HTMLElement>('.ws-pch'),
      pc = el.closest<HTMLElement>('.ws-pc');
    if (manage && (bk || (pch && pc))) {
      const page = pages.find((p) => p.id === pc?.dataset.page);
      if (!bk && page?.home) return; // Startseite bleibt oben
      drag.current = {
        kind: bk ? 'block' : 'page',
        id: bk ? bk.dataset.blk! : pc!.dataset.page!,
        el: (bk ?? pc)!,
        sx: e.clientX,
        sy: e.clientY,
        started: false,
        ox: 0,
        oy: 0,
        target: null
      };
      return;
    }
    if (pc) return;
    const t = tf.current;
    if (!t) return;
    pan.current = { sx: e.clientX, sy: e.clientY, ox: t.x, oy: t.y, moved: false };
    vpRef.current?.classList.add('ws-panning');
  };

  // ---- Anlegen ---------------------------------------------------------------------
  const addPage = async (parentId: string | null, section: 'main' | 'footer', index?: number) => {
    const s = await ops([{ op: 'page.add', parentId, section, ...(index !== undefined ? { index } : {}) }], 'Seite angelegt');
    const id = s?.created?.[0];
    if (id) {
      pendingCenter.current = id;
      fresh.current = id;
      select(id);
    }
  };
  const addBlock = async (pageId: string) => {
    const s = await ops([{ op: 'block.add', pageId }], 'Block angelegt – Name und Text eintragen');
    const id = s?.created?.[0];
    if (id) {
      fresh.current = id;
      select(pageId, id);
    }
  };
  const onCardClick = (e: React.MouseEvent) => {
    if (Date.now() - suppressClick.current < 300) return;
    const el = e.target as HTMLElement;
    const bk = el.closest<HTMLElement>('.ws-bk'),
      pc = el.closest<HTMLElement>('.ws-pc');
    if (bk) select(bk.dataset.page!, bk.dataset.blk!);
    else if (pc) select(pc.dataset.page!);
  };
  const onDouble = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const bk = el.closest<HTMLElement>('.ws-bk'),
      pc = el.closest<HTMLElement>('.ws-pc');
    if (bk) props.openTexts(bk.dataset.page!, bk.dataset.blk!);
    else if (pc) props.openTexts(pc.dataset.page!);
  };

  const share = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      props.toast('Link kopiert. Wer ihn öffnet, landet nach der Anmeldung genau hier.');
    } catch {
      await dialog.prompt('Link auf diese Ansicht:', { initial: url, optional: true });
    }
  };

  // ---- Darstellung -------------------------------------------------------------------
  const bg = site.bg;
  const lightBg = bg.type === 'light' || (bg.type === 'color' && lum(bg.color || '#000') > 0.35);
  const rootStyle = {
    height,
    '--ws-color': bg.color || '#3a3d40',
    '--ws-dim': bg.dim ?? 0.35,
    '--ws-img': bg.type === 'image' && bg.image ? `url("${props.api.url(`/files/${bg.image}`)}")` : 'none',
    '--ws-line': lightBg ? '#00000059' : '#ffffff55',
    '--ws-bandink': lightBg ? '#1d1e1e' : '#ffffffcc'
  } as CSSProperties;
  const home = homeOf(pages);
  const selPage = pages.find((p) => p.id === sel.page) ?? null;

  return (
    <div
      ref={rootRef}
      className={`ws-root${compact ? ' compact' : ''}${manage ? ' canedit' : ''}${selPage ? ' withside' : ''}`}
      data-bg={bg.type}
      data-cards={bg.cards}
      style={rootStyle}
    >
      <div ref={vpRef} className="ws-vp" onPointerDown={onPointerDown} onClick={onCardClick} onDoubleClick={onDouble}>
        <div ref={worldRef} className="ws-world">
          <svg className="ws-edges" width={L.w} height={L.h} aria-hidden="true">
            {L.edges.map(([a, b]) => {
              const p = L.pos[a],
                q = L.pos[b];
              if (!p || !q) return null;
              const x1 = p.x + W / 2,
                y1 = p.y + p.h,
                x2 = q.x + W / 2,
                y2 = q.y,
                my = y1 + GY / 2;
              return <path key={`${a}-${b}`} d={`M${x1} ${y1}V${my}H${x2}V${y2}`} />;
            })}
          </svg>
          {pages.map((p) => {
            const pos = L.pos[p.id];
            const bl = blocksOf(site, p.id);
            const open = bl.filter((b) => b.open).length;
            const style = {
              left: pos?.x ?? 0,
              top: pos?.y ?? 0,
              width: W,
              ...(p.color ? { '--pc': p.color, '--pct': inkOn(p.color) } : {})
            } as CSSProperties;
            const sibs = p.parentId
              ? childrenOf(pages.find((x) => x.id === p.parentId) ?? p, pages)
              : sortPages(pages.filter((x) => !x.parentId && x.section === p.section && !x.home));
            return (
              <div
                key={p.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(p.id, el);
                  else cardRefs.current.delete(p.id);
                }}
                className={`ws-pc${p.color ? ' tinted' : ''}${sel.page === p.id && !sel.block ? ' sel' : ''}${indicator && 'dropin' in indicator && indicator.dropin === p.id ? ' dropin' : ''}`}
                data-page={p.id}
                style={style}
              >
                <div
                  className="ws-pch"
                  title={manage && !p.home ? 'Ziehen zum Verschieben · Doppelklick öffnet die Texte' : 'Doppelklick öffnet die Texte'}
                >
                  {manage && !p.home && (
                    <span className="ws-dots" aria-hidden="true">
                      •••
                    </span>
                  )}
                  <span className="ws-pt">{p.title}</span>
                  {open > 0 && (
                    <span className="ws-n" title="Offene Fragen">
                      !
                    </span>
                  )}
                </div>
                <div className="ws-pcb">
                  {bl.map((b) => (
                    <BlockChip key={b.id} b={b} sel={sel.block === b.id} />
                  ))}
                  {!bl.length && <div className="ws-none">Noch keine Blöcke</div>}
                </div>
                {manage && (
                  <>
                    <button
                      type="button"
                      className="ws-addb"
                      onClick={(e) => {
                        e.stopPropagation();
                        void addBlock(p.id);
                      }}
                    >
                      + Block
                    </button>
                    <button
                      type="button"
                      className="ws-h ws-h-b"
                      title="Unterseite anlegen"
                      aria-label={`Unterseite von ${p.title} anlegen`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void addPage(p.home ? null : p.id, p.section);
                      }}
                    >
                      +
                    </button>
                    {!p.home && (
                      <button
                        type="button"
                        className="ws-h ws-h-r"
                        title="Seite daneben anlegen"
                        aria-label={`Seite neben ${p.title} anlegen`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void addPage(p.parentId, p.section, sibs.findIndex((x) => x.id === p.id) + 1);
                        }}
                      >
                        +
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
          <div
            className={`ws-band${indicator && 'dropin' in indicator && indicator.dropin === 'band' ? ' dropin' : ''}`}
            style={{ top: L.bandY, width: L.w }}
          >
            <span>Legal / Rechtliches</span>
            {manage && (
              <button type="button" onClick={() => void addPage(null, 'footer')}>
                + Rechtliche Seite
              </button>
            )}
          </div>
          {indicator && 'style' in indicator && <div className="ws-ind" style={indicator.style} />}
        </div>
      </div>

      {viewers.length > 0 && (
        <div className="ws-here" aria-label="Gerade hier">
          {viewers.map((v) => (
            <b key={v.key} title={`${v.name}${v.editing ? ' schreibt gerade' : ' ist hier'}`} className={v.editing ? 'ed' : ''}>
              {initials(v.name)}
            </b>
          ))}
        </div>
      )}

      <div className="ws-bar" role="toolbar" aria-label="Sitemap">
        <button
          type="button"
          onClick={() => {
            const v = vpSize();
            zoomAt(0.8, v.w / 2, v.h / 2);
          }}
          title="Verkleinern (Strg + Mausrad)"
          aria-label="Verkleinern"
        >
          −
        </button>
        <span className="ws-z">{zoomLabel} %</span>
        <button
          type="button"
          onClick={() => {
            const v = vpSize();
            zoomAt(1.25, v.w / 2, v.h / 2);
          }}
          title="Vergrößern"
          aria-label="Vergrößern"
        >
          +
        </button>
        <button type="button" onClick={fit} title="Ganze Sitemap zeigen">
          Einpassen
        </button>
        <span className="ws-sep" />
        <button
          type="button"
          className={compact ? 'on' : ''}
          title="Nur Seiten zeigen, Blöcke ausblenden"
          onClick={() => {
            const c = !compact;
            setCompact(c);
            setHeights({});
            localStorage.setItem(COMPACT_KEY, c ? '1' : '0');
          }}
        >
          Nur Seiten
        </button>
        {manage && (
          <button type="button" onClick={() => void addPage(null, 'main')} title="Seite auf oberster Ebene anlegen">
            + Seite
          </button>
        )}
        {manage && (
          <button type="button" className={pop ? 'on' : ''} onClick={() => setPop(!pop)} title="Hintergrund und Karten für diese Sitemap">
            Hintergrund
          </button>
        )}
        <span className="ws-sep" />
        <button type="button" onClick={share} title="Link auf diese Ansicht kopieren">
          Ansicht teilen
        </button>
        {props.toolbarExtra}
      </div>

      {pop && manage && <BackgroundPop site={site} api={props.api} ops={ops} uploadBg={props.uploadBg} onClose={() => setPop(false)} />}

      {selPage && (
        <SidePanel
          key={`${selPage.id}-${sel.block ?? ''}`}
          {...props}
          page={selPage}
          home={home}
          fresh={fresh}
          onAddBlock={() => addBlock(selPage.id)}
          onAddChild={() => addPage(selPage.home ? null : selPage.id, selPage.section)}
        />
      )}
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((x) => x[0])
    .join('')
    .toUpperCase() || '?';

function BlockChip({ b, sel }: { b: Block; sel: boolean }) {
  const c = b.color || DEFAULT_BLOCK;
  return (
    <div
      className={`ws-bk${sel ? ' sel' : ''}`}
      data-blk={b.id}
      data-page={b.pageId}
      style={{ '--bc': c, '--bt': inkOn(c) } as CSSProperties}
      title={b.empty ? `${b.label} – noch kein Text` : b.label}
      tabIndex={0}
      role="button"
    >
      <span className="ws-bl">{b.label}</span>
      {b.open && (
        <i className="q" title="Offene Fragen">
          !
        </i>
      )}
      {b.empty && <i className="e">leer</i>}
      {b.files.length > 0 && (
        <i className="f" title={`${b.files.length} Anhang/Anhänge`}>
          ⎘{b.files.length}
        </i>
      )}
    </div>
  );
}

function Swatches({
  value,
  onPick,
  list = PAL,
  none = 'Standard'
}: {
  value: string;
  onPick: (c: string) => void;
  list?: [string, string][];
  none?: string;
}) {
  return (
    <div className="ws-sw">
      {none && (
        <button type="button" className={`none${!value ? ' on' : ''}`} title={none} aria-label={none} onClick={() => onPick('')}>
          ∅
        </button>
      )}
      {list.map(([n, c]) => (
        <button
          type="button"
          key={c}
          style={{ background: c }}
          className={value === c ? 'on' : ''}
          title={n}
          aria-label={n}
          onClick={() => onPick(c)}
        />
      ))}
    </div>
  );
}

function BackgroundPop({
  site,
  api,
  ops,
  uploadBg,
  onClose
}: {
  site: Site;
  api: ModuleViewProps['api'];
  ops: Ops;
  uploadBg: (f: File) => Promise<void>;
  onClose: () => void;
}) {
  const bg = site.bg;
  const file = useRef<HTMLInputElement>(null);
  const [dim, setDim] = useState(bg.dim);
  const dimTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  return (
    <div className="ws-pop" role="dialog" aria-label="Hintergrund">
      <button type="button" className="x" onClick={onClose} aria-label="Schließen">
        ×
      </button>
      <b>Hintergrund</b>
      <span className="hint">gilt für alle, die diese Sitemap sehen</span>
      <div className="ws-seg">
        {(
          [
            ['room', 'Raum (dunkel)'],
            ['light', 'Hell'],
            ['color', 'Farbe'],
            ['image', 'Bild']
          ] as const
        ).map(([k, n]) => (
          <button
            type="button"
            key={k}
            className={bg.type === k ? 'on' : ''}
            onClick={() => (k === 'image' && !site.assets.length ? file.current?.click() : void ops([{ op: 'bg', type: k }]))}
          >
            {n}
          </button>
        ))}
      </div>
      {bg.type === 'color' && (
        <>
          <Swatches value={bg.color} list={BGPAL} none="" onPick={(c) => void ops([{ op: 'bg', type: 'color', color: c }])} />
          <label className="ws-pick">
            Eigene Farbe{' '}
            <input
              type="color"
              value={bg.color || '#3a3d40'}
              onChange={(e) => void ops([{ op: 'bg', type: 'color', color: e.target.value }])}
            />
          </label>
        </>
      )}
      {bg.type === 'image' && (
        <>
          <div className="ws-imgs">
            {site.assets.map((a) => (
              <button
                type="button"
                key={a.id}
                className={bg.image === a.id ? 'on' : ''}
                title={a.name}
                style={{ backgroundImage: `url("${api.url(`/files/${a.id}`)}")` }}
                onClick={() => void ops([{ op: 'bg', type: 'image', image: a.id }])}
              />
            ))}
            <button type="button" className="upl" onClick={() => file.current?.click()}>
              + Bild
            </button>
          </div>
          <label className="ws-pick">
            Abdunkeln
            <input
              type="range"
              min={0}
              max={0.85}
              step={0.05}
              value={dim}
              onChange={(e) => {
                const v = +e.target.value;
                setDim(v);
                clearTimeout(dimTimer.current);
                dimTimer.current = setTimeout(() => void ops([{ op: 'bg', dim: v }]), 400);
              }}
            />
          </label>
        </>
      )}
      <b>Karten</b>
      <div className="ws-seg">
        {(
          [
            ['light', 'Hell'],
            ['dark', 'Dunkel']
          ] as const
        ).map(([k, n]) => (
          <button type="button" key={k} className={bg.cards === k ? 'on' : ''} onClick={() => void ops([{ op: 'bg', cards: k }])}>
            {n}
          </button>
        ))}
      </div>
      <input
        ref={file}
        type="file"
        hidden
        accept=".jpg,.jpeg,.png,.webp"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) await uploadBg(f);
        }}
      />
    </div>
  );
}

function SidePanel(
  props: Props & { page: Page; home: Page | null; fresh: { current: string | null }; onAddBlock: () => void; onAddChild: () => void }
) {
  const { page, site, manage, sel, select, ops } = props;
  const dialog = useDialog();
  const bl = blocksOf(site, page.id);
  const b = sel.block ? (bl.find((x) => x.id === sel.block) ?? null) : null;
  const [title, setTitle] = useState(page.title);
  const [label, setLabel] = useState(b?.label ?? '');
  const chain = crumbs(page, site.pages);
  // Neu angelegte Seite oder neuer Block: Namensfeld gleich markieren
  const focusRef = useCallback(
    (el: HTMLInputElement | null) => {
      const id = b ? b.id : page.id;
      if (el && props.fresh.current === id) {
        props.fresh.current = null;
        el.focus();
        el.select();
      }
    },
    [b, page.id, props.fresh]
  );

  const saveTitle = () => {
    const v = title.trim();
    if (v && v !== page.title) void ops([{ op: 'page.update', id: page.id, title: v }], 'Seitentitel gespeichert');
  };
  const saveLabel = () => {
    const v = label.trim();
    if (b && v && v !== b.label) void ops([{ op: 'block.update', id: b.id, label: v }], 'Blockname gespeichert');
  };
  const delPage = async () => {
    const texts = [page.id, ...descendantsOf(page.id, site.pages)].flatMap((id) => blocksOf(site, id)).filter((x) => !x.empty).length;
    const kids = descendantsOf(page.id, site.pages).length;
    const ok = await dialog.confirm(`Seite „${page.title}“ löschen?`, {
      danger: true,
      ok: 'Löschen',
      detail: (
        <>
          {kids > 0 && (
            <p>
              Auch {kids} Unterseite{kids > 1 ? 'n' : ''} werden gelöscht.
            </p>
          )}
          {texts > 0 && (
            <p>
              <b>
                {texts} Block{texts > 1 ? 'texte' : 'text'} mit Inhalt
              </b>{' '}
              gehen mit in den Papierkorb.
            </p>
          )}
          <p>Im Papierkorb bleibt alles 30 Tage und lässt sich wiederherstellen.</p>
        </>
      )
    });
    if (!ok) return;
    select(page.parentId);
    await ops([{ op: 'page.delete', id: page.id }], 'Seite gelöscht (im Papierkorb)');
  };
  const delBlock = async () => {
    if (!b) return;
    const ok = await dialog.confirm(`Block „${b.label}“ löschen?`, {
      danger: true,
      ok: 'Löschen',
      detail: b.empty ? undefined : <p>Der Text geht mit in den Papierkorb und lässt sich 30 Tage lang wiederherstellen.</p>
    });
    if (!ok) return;
    select(page.id);
    await ops([{ op: 'block.delete', id: b.id }], 'Block gelöscht (im Papierkorb)');
  };

  return (
    <aside className="ws-side" aria-label="Details">
      <button type="button" className="x" onClick={() => select(null)} aria-label="Schließen" title="Schließen (Esc)">
        ×
      </button>
      <div className="ws-crumb">
        {page.section === 'footer' && 'Legal · '}
        {chain.map((c) => (
          <span key={c.id}>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                select(c.id);
              }}
            >
              {c.title}
            </a>{' '}
            ›{' '}
          </span>
        ))}
        {b ? (
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              select(page.id);
            }}
          >
            {page.title}
          </a>
        ) : (
          page.title
        )}
        {b && ' › Block'}
      </div>
      {b ? (
        <>
          {manage ? (
            <>
              <label className="ws-l" htmlFor="ws-label">
                Name des Blocks
              </label>
              <Input
                id="ws-label"
                ref={focusRef}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                onBlur={saveLabel}
                onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
              />
              <label className="ws-l">Farbe</label>
              <Swatches value={b.color} onPick={(c) => void ops([{ op: 'block.update', id: b.id, color: c }])} />
            </>
          ) : (
            <h2>{b.label}</h2>
          )}
          <div className="ws-sideed">
            <BlockEditor
              block={b}
              api={props.api}
              editable={props.canWrite}
              staff={props.staff}
              principalId={props.principalId}
              aiEnabled={props.aiEnabled && manage}
              toast={props.toast}
              onChanged={props.reload}
              onDirty={props.onDirty}
              compact
            />
          </div>
          <p className="ws-acts">
            <Button variant="ghost" onClick={() => props.openTexts(page.id, b.id)}>
              In der Textansicht öffnen →
            </Button>
            {manage && (
              <Button variant="danger" onClick={delBlock}>
                Block löschen
              </Button>
            )}
          </p>
          {!manage && (
            <p className="ws-hint">
              Struktur, Farben und Reihenfolge legt VOGELE fest. Texte und Anhänge können Sie hier direkt hinterlegen.
            </p>
          )}
        </>
      ) : (
        <>
          {manage ? (
            <>
              <label className="ws-l" htmlFor="ws-title">
                Seitentitel
              </label>
              <Input
                id="ws-title"
                ref={focusRef}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={saveTitle}
                onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
              />
              <label className="ws-l">Farbe der Kopfzeile</label>
              <Swatches value={page.color} onPick={(c) => void ops([{ op: 'page.update', id: page.id, color: c }])} />
            </>
          ) : (
            <h2>{page.title}</h2>
          )}
          <p className="ws-meta2">
            {bl.length} Blöcke ·{' '}
            {bl.filter((x) => x.open).length ? `${bl.filter((x) => x.open).length} mit offenen Fragen` : 'keine offenen Fragen'}
          </p>
          <p className="ws-acts">
            <Button variant="primary" onClick={() => props.openTexts(page.id)}>
              Texte dieser Seite →
            </Button>
          </p>
          <div className="ws-sl">
            {bl.map((x) => (
              <button type="button" key={x.id} className="ws-sli" onClick={() => select(page.id, x.id)}>
                <span className="dot" style={{ background: x.color || DEFAULT_BLOCK }} />
                <span>{x.label}</span>
                {x.open && <i>!</i>}
                {x.empty && <small>leer</small>}
              </button>
            ))}
          </div>
          {manage && (
            <>
              <p className="ws-acts">
                <Button onClick={props.onAddBlock}>+ Block</Button>
                <Button onClick={props.onAddChild}>+ Unterseite</Button>
                {!page.home && (
                  <Button variant="danger" onClick={delPage}>
                    Seite löschen
                  </Button>
                )}
              </p>
              <p className="ws-hint">
                Seiten an der Kopfzeile ziehen: auf eine Seite = darunter einhängen, an den linken oder rechten Rand = daneben einreihen,
                auf das Band „Legal“ = rechtliche Seite. Blöcke lassen sich innerhalb einer Seite und zwischen Seiten verschieben.
              </p>
            </>
          )}
        </>
      )}
    </aside>
  );
}

function descendantsOf(id: string, pages: Page[]): string[] {
  const out: string[] = [];
  const q = [id];
  while (q.length) {
    const c = q.shift()!;
    for (const p of pages)
      if (p.parentId === c) {
        out.push(p.id);
        q.push(p.id);
      }
  }
  return out;
}
