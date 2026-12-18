/** Datenformen, wie sie der Server-Teil unter /site liefert (Oberfläche). */
export interface Page {
  id: string;
  parentId: string | null;
  section: 'main' | 'footer';
  position: number;
  title: string;
  color: string;
  home: boolean;
}
/** Anhang an einem Block. */
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}
/** Ein Inhaltsblock einer Seite. */
export interface Block {
  id: string;
  pageId: string;
  position: number;
  label: string;
  color: string;
  html: string;
  empty: boolean;
  open: boolean;
  textUpdatedAt: string;
  textUpdatedByName: string;
  files: Attachment[];
}
/** Hintergrund der Sitemap. */
export interface Background {
  type: 'room' | 'light' | 'color' | 'image';
  color: string;
  image: string;
  dim: number;
  cards: 'light' | 'dark';
}
/** Kompletter Stand der Website: Seiten, Blöcke, Hintergrund, Revision. */
export interface Site {
  rev: string;
  bg: Background;
  assets: { id: string; name: string }[];
  pages: Page[];
  blocks: Block[];
  created?: string[];
}

/** Palette „SB 2026“ (6 Töne), dazu „Standard“ (leer) */
export const PAL: [string, string][] = [
  ['Nachtblau', '#2d3f54'],
  ['Dunkelblau', '#004c94'],
  ['Hellblau', '#3c93fa'],
  ['Petrol', '#028183'],
  ['Smaragd', '#1dbd8e'],
  ['Hellgrün', '#73cc80']
];
/** Hintergrundfarben mit Namen für die Auswahl. */
export const BGPAL: [string, string][] = [
  ['Anthrazit', '#232526'],
  ['Nachtblau', '#2d3f54'],
  ['Schiefer', '#52647a'],
  ['Dunkelblau', '#004c94'],
  ['Papier', '#f1efe9'],
  ['Weiß', '#ffffff']
];
/** Blockfarbe ohne eigene Auswahl. */
export const DEFAULT_BLOCK = '#3d4043';

const hex2rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
/** Helligkeit einer Farbe (0–1), um Schrift hell oder dunkel zu wählen. */
export const lum = (h: string) => {
  const [r, g, b] = hex2rgb(h).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Schriftfarbe, die auf `h` gut lesbar ist */
export const inkOn = (h: string) => (lum(h) > 0.32 ? '#1d1e1e' : '#ffffff');

/** Seiten nach Position sortiert, gefiltert */
export const sortPages = (pages: Page[]) => [...pages].sort((a, b) => a.position - b.position);
/** Blöcke einer Seite in ihrer Reihenfolge. */
export const blocksOf = (site: Site, pageId: string) =>
  site.blocks.filter((b) => b.pageId === pageId).sort((a, b) => a.position - b.position);
/** Die Startseite (oder null). */
export const homeOf = (pages: Page[]) => pages.find((p) => p.home) ?? null;

/**
 * Kinder im Baum. Die Startseite ist die sichtbare Wurzel: die oberste Ebene der
 * Hauptnavigation hängt darunter.
 */
export function childrenOf(p: Page, pages: Page[]): Page[] {
  if (p.home) return sortPages(pages.filter((x) => x.section === 'main' && !x.parentId && !x.home));
  return sortPages(pages.filter((x) => x.parentId === p.id));
}

/** Lesereihenfolge mit Tiefe (Startseite, Hauptnavigation, dann Legal) */
export function ordered(pages: Page[]): { page: Page; depth: number }[] {
  const out: { page: Page; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (p: Page, d: number) => {
    if (seen.has(p.id) || d > 60) return;
    seen.add(p.id);
    out.push({ page: p, depth: d });
    for (const c of childrenOf(p, pages)) walk(c, d + 1);
  };
  const home = homeOf(pages);
  if (home) walk(home, 0);
  for (const p of sortPages(pages.filter((x) => x.section === 'footer' && !x.parentId))) walk(p, 0);
  for (const p of pages) if (!seen.has(p.id)) walk(p, 0);
  return out;
}

/** Elternkette einer Seite (ohne die Seite selbst) */
export function crumbs(p: Page, pages: Page[]): Page[] {
  const out: Page[] = [];
  const byId = new Map(pages.map((x) => [x.id, x]));
  let c: Page | undefined = p;
  const home = homeOf(pages);
  while (c?.parentId && out.length < 60) {
    c = byId.get(c.parentId);
    if (c) out.unshift(c);
  }
  if (home && p.section === 'main' && !p.home) out.unshift(home);
  return out;
}
