/**
 * Texte der Website-Blöcke sind HTML aus dem Editor. Hier wird es bereinigt:
 * nur eine kurze Liste von Auszeichnungen bleibt, alle Attribute fallen weg,
 * Skripte, Stile, eingebettete Objekte usw. werden samt Inhalt entfernt.
 *
 * Bewusst ohne DOM-Bibliothek, damit es im Server und in Tests gleich läuft.
 * Die Datei hat keine Abhängigkeiten und wird auch von der Oberfläche genutzt.
 */

/** Erlaubte Tags. h6 = Kicker (kleine Zeile über der Überschrift). */
export const ALLOWED = new Set(['p', 'h2', 'h3', 'h6', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'br']);
/** Diese Tags werden mitsamt Inhalt entfernt */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'textarea', 'select', 'head', 'title', 'xml']);
/** Diese Tags werden zu Absätzen */
const AS_PARAGRAPH = new Set(['div', 'h1', 'h4', 'h5', 'blockquote', 'section', 'article', 'header', 'footer']);
const VOID = new Set(['br']);

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<![^>]*>?|<\?[^>]*>?|<\/?([a-zA-Z][a-zA-Z0-9-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</g;
const ENTITY = /&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});/y;

/** Text sicher machen: < und > maskieren, & nur lassen, wenn es eine gültige Entität beginnt. */
function escapeText(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '<') out += '&lt;';
    else if (c === '>') out += '&gt;';
    else if (c === '"') out += '&quot;';
    else if (c === '&') {
      ENTITY.lastIndex = i;
      const m = ENTITY.exec(s);
      if (m) { out += m[0]; i += m[0].length - 1; } else out += '&amp;';
    } else out += c;
  }
  return out;
}

/** Bereinigt HTML aus dem Editor. Ergebnis enthält nur Tags aus `ALLOWED`, ohne Attribute. */
export function cleanHtml(input: string): string {
  const out: string[] = [];
  const stack: string[] = [];
  let drop: string | null = null;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(input); m; m = TOKEN.exec(input)) {
    const tok = m[0];
    const name = m[1]?.toLowerCase();
    if (drop) {
      if (name === drop && tok.startsWith('</')) drop = null;
      continue;
    }
    if (tok.startsWith('<!') || tok.startsWith('<?')) continue;
    if (!name) { out.push(escapeText(tok)); continue; }
    const closing = tok.startsWith('</');
    if (DROP_WITH_CONTENT.has(name)) { if (!closing && !tok.endsWith('/>')) drop = name; continue; }
    const tag = AS_PARAGRAPH.has(name) ? 'p' : name;
    if (!ALLOWED.has(tag)) continue;
    if (VOID.has(tag)) { if (!closing) out.push('<br>'); continue; }
    if (!closing) {
      // Absätze und Überschriften schachteln nicht: offenen Block vorher schließen
      if (/^(p|h2|h3|h6)$/.test(tag)) closeBlocks(out, stack);
      stack.push(tag);
      out.push(`<${tag}>`);
    } else {
      const at = stack.lastIndexOf(tag);
      if (at < 0) continue;
      while (stack.length > at) out.push(`</${stack.pop()}>`);
    }
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return out.join('').replace(/<(p|h2|h3|h6|strong|b|em|i|u|li|ul|ol)><\/\1>/g, '').trim();
}

function closeBlocks(out: string[], stack: string[]) {
  const at = stack.findIndex((t) => /^(p|h2|h3|h6)$/.test(t));
  if (at < 0) return;
  while (stack.length > at) out.push(`</${stack.pop()}>`);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '' };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

/** Nur der Text, ohne Auszeichnungen (für Suche, Vorschau, Claude) */
export function textOf(html: string): string {
  return decodeEntities(html.replace(/<br>/g, '\n').replace(/<\/(p|h2|h3|h6|li)>/g, '\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
}

/** Offene Fragen stehen im Text in eckigen Klammern, z. B. [Zahl bestätigen] */
export const hasOpenQuestion = (html: string) => /\[[^\]\n]+\]/.test(textOf(html));

/** Bereinigtes HTML in Markdown (für den Export) */
export function toMarkdown(html: string): string {
  let s = html
    .replace(/<h2>/g, '\n## ').replace(/<h3>/g, '\n### ').replace(/<h6>/g, '\n')
    .replace(/<\/(h2|h3)>/g, '\n\n').replace(/<\/h6>/g, '\n')
    .replace(/<(strong|b)>/g, '**').replace(/<\/(strong|b)>/g, '**')
    .replace(/<(em|i)>/g, '*').replace(/<\/(em|i)>/g, '*')
    .replace(/<\/?u>/g, '')
    .replace(/<li>/g, '- ').replace(/<\/li>/g, '\n')
    .replace(/<\/?(ul|ol)>/g, '\n')
    .replace(/<br>/g, '  \n')
    .replace(/<p>/g, '').replace(/<\/p>/g, '\n\n');
  s = decodeEntities(s.replace(/<[^>]+>/g, ''));
  return s.replace(/[ \t]+\n/g, (m) => (m.startsWith('  ') ? '  \n' : '\n')).replace(/\n{3,}/g, '\n\n').trim();
}
