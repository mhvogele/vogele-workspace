/**
 * V-SPACE-Inhalt (CONFIG) als Zod-Schema, Bereinigung und Einbau ins Framework.
 */
import { z } from 'zod';

const txt = (max = 2000) => z.string().max(max).default('');

/** Begrüßung: erste Station, zeigt Logo, Headline und Eckdaten. */
export const welcomeStation = z.object({
  type: z.literal('welcome'),
  title: txt(80),
  headline: txt(300),
  text: txt(2000)
});
/** Inhaltsfolie im festen Raster (Text, Text + Bild, Kernaussage, Claim, langer Text). */
export const cxStation = z.object({
  type: z.literal('cx'),
  layout: z.enum(['split', 'text']).default('text'),
  title: txt(80),
  kicker: txt(80),
  headline: txt(300).optional(),
  lead: txt(1000).optional(),
  body: z.array(z.string().max(4000)).max(8).optional(),
  /** Bild: img/<datei> (hochgeladen) */
  image: z
    .string()
    .regex(/^img\/[a-zA-Z0-9._-]+$/)
    .optional(),
  formula: txt(500).optional(),
  columns: z.boolean().optional(),
  glyph: z.string().max(12).optional(),
  bare: z.boolean().optional(),
  claim: z.boolean().optional(),
  sideQuote: z.boolean().optional(),
  quote: z.array(z.string().max(4000)).max(12).optional()
});
/** Abschluss: letzte Station mit nächsten Schritten. */
export const outroStation = z.object({
  type: z.literal('outro'),
  title: txt(80),
  kicker: txt(80),
  headline: txt(300),
  text: txt(2000)
});
/** Bildfolie: ein fertig gestaltetes Bild (z. B. PNG-Export aus dem Layout) füllt die ganze Folie. Am besten 16:9, 1920 × 1080 px. */
export const imageStation = z.object({
  type: z.literal('image'),
  title: txt(80),
  kicker: txt(80),
  headline: txt(300),
  src: z.string().regex(/^img\/[a-zA-Z0-9._-]+$/)
});
/** Eine Station (Folie) der Präsentation. */
export const station = z.discriminatedUnion('type', [welcomeStation, cxStation, imageStation, outroStation]);
/** Eine Station (Folie) der Präsentation. */
export type Station = z.infer<typeof station>;

/** Das Bild, das eine Station verwendet (Inhaltsfolie mit Bild oder Bildfolie) */
export function stationImage(s: Station): string | undefined {
  return s.type === 'cx' ? s.image : s.type === 'image' ? s.src : undefined;
}

/** Folientitel aus einem Dateinamen: „02_Moodboard-final.png“ → „Moodboard final“ */
export function titleFromFile(name: string): string {
  const t = name
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/^[\d\s._-]+/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (t || 'Folie').slice(0, 80);
}

/** Schema einer Präsentation beim Speichern: Rahmen und Stationen (Begrüßung zuerst, Abschluss zuletzt). */
export const deckInput = z
  .object({
    title: z.string().trim().min(1).max(200),
    clientName: z.string().trim().min(1).max(120),
    anlass: z.string().trim().max(120).default('Konzeptpräsentation'),
    datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    duration: z.string().trim().max(60).default('ca. 10 Minuten'),
    contact: z.string().regex(/^[a-z]{1,6}$/),
    feedbackTo: z.string().email().default('info@vogele.io'),
    /** Logo/Key Visual als data-URI (SVG/PNG/JPG), leer = Platzhalter */
    logo: z
      .string()
      .max(400_000)
      .regex(/^(data:image\/(svg\+xml|png|jpeg|webp);base64,[A-Za-z0-9+/=]+)?$/)
      .default(''),
    stations: z.array(station).min(2).max(30)
  })
  .superRefine((d, ctx) => {
    if (d.stations[0]?.type !== 'welcome')
      ctx.addIssue({ code: 'custom', path: ['stations'], message: 'Die erste Station muss „welcome“ sein.' });
    if (d.stations[d.stations.length - 1]?.type !== 'outro')
      ctx.addIssue({ code: 'custom', path: ['stations'], message: 'Die letzte Station muss „outro“ sein.' });
    if (d.stations.filter((s) => s.type === 'welcome').length !== 1 || d.stations.filter((s) => s.type === 'outro').length !== 1) {
      ctx.addIssue({ code: 'custom', path: ['stations'], message: 'Es gibt genau eine Begrüßung und einen Abschluss.' });
    }
  });
/** Präsentation beim Speichern. */
export type DeckInput = z.infer<typeof deckInput>;

/** Reiner Text ohne spitze Klammern, für Felder, die das Framework ungefiltert einsetzt. */
export function plain(s: string): string {
  return s.replace(/[<>]/g, '');
}

/** Erlaubte Auszeichnung in Texten, wie im Framework beschrieben: <b>, <em>, <span class='l'|'lt'>, <br>. */
export function cleanText(s: string): string {
  return s
    .replace(/<(\/?)(b|em|span|br)\b([^>]*)>/gi, (_m, slash: string, tag: string, attrs: string) => {
      const t = tag.toLowerCase();
      if (slash) return t === 'br' ? '' : `\u0000/${t}\u0001`;
      if (t === 'br') return '\u0000br\u0001';
      const cls = attrs.match(/class\s*=\s*["']\s*(l|lt)\s*["']/i);
      return cls ? `\u0000${t} class='${cls[1].toLowerCase()}'\u0001` : `\u0000${t}\u0001`;
    })
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\u0000/g, '<')
    .replace(/\u0001/g, '>');
}

/** Alle Texte einer Station bereinigen */
export function cleanStation(s: Station): Station {
  const c = (v: unknown): any => (typeof v === 'string' ? cleanText(v) : Array.isArray(v) ? v.map(c) : v);
  const out: any = {};
  for (const [k, v] of Object.entries(s)) out[k] = k === 'type' || k === 'layout' || k === 'image' || k === 'src' ? v : c(v);
  return out;
}

/** Kurzname für Ordner und Kennungen: klein, ohne Umlaute und Sonderzeichen, höchstens 40 Zeichen. */
export function slugify(s: string) {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'praesentation'
  );
}

/** Das CONFIG-Objekt in der Form, die das Framework erwartet */
export function toConfig(d: DeckInput, idSuffix: string) {
  return {
    id: `${slugify(d.clientName)}-${d.datum.slice(0, 7)}-${idSuffix}`,
    preset: 'universe',
    client: { name: plain(d.clientName), project: plain(d.title), logo: d.logo, accent: '' },
    duration: plain(d.duration),
    contact: d.contact,
    feedbackTo: d.feedbackTo,
    stations: d.stations.map(cleanStation)
  };
}

/** Ersetzt nur den CONFIG-Block. `<` wird als \u003c geschrieben, damit kein </script> im Text das Skript beenden kann. */
export function renderHtml(before: string, after: string, config: unknown): string {
  const json = JSON.stringify(config, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `${before}const CONFIG = ${json};${after}`;
}

/** meta.json für den Kundenraum */
export function toMeta(d: DeckInput, contactName: string, frameworkVersion: string, id: string) {
  return {
    titel: d.title,
    datum: d.datum,
    anlass: d.anlass,
    dauer: d.duration,
    ansprechpartner: contactName,
    id,
    framework: frameworkVersion
  };
}
