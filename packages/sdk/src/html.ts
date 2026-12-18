/**
 * HTML aus den WYSIWYG-Editoren (Website-Texte, Notizen, Beschreibungen, V-SPACE) bereinigen
 * und umwandeln. Gilt im Server und in der Oberfläche gleich.
 *
 * Nur eine kurze Liste von Auszeichnungen bleibt, Attribute fallen weg, Skripte, Stile,
 * eingebettete Objekte usw. werden samt Inhalt entfernt. Bewusst ohne DOM-Bibliothek.
 */

/** Erlaubte Tags. h6 = Kicker (kleine Zeile über der Überschrift). */
export const ALLOWED = new Set(['p', 'h2', 'h3', 'h6', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'br']);
/** Im Inline-Modus (einzelne Zeile, z. B. V-SPACE-Texte) nur diese */
const INLINE = new Set(['strong', 'b', 'em', 'i', 'u', 'br']);
/** Einzige erlaubte Attribute: Checkliste (ul class="todo") und erledigter Punkt (li class="done") */
const KEEP_CLASS: Record<string, string> = { ul: 'todo', li: 'done' };
/** Diese Tags werden mitsamt Inhalt entfernt */
const DROP_WITH_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'template',
  'noscript',
  'svg',
  'math',
  'textarea',
  'select',
  'head',
  'title',
  'xml'
]);
/** Diese Tags werden zu Absätzen */
const AS_PARAGRAPH = new Set(['div', 'h1', 'h4', 'h5', 'blockquote', 'section', 'article', 'header', 'footer']);
const VOID = new Set(['br']);

const TAG_START = /<\/?([a-zA-Z][a-zA-Z0-9-]{0,40})\b/y;

/**
 * Zerlegt HTML in Tokens: Text, Tags, Kommentare. Arbeitet in einem Durchgang über die Eingabe
 * (linear). Ein Regex-Tokenizer würde bei jedem `<a ` ohne schließendes `>` bis zum Textende
 * suchen und lange Eingaben quadratisch lange verarbeiten; das blockierte den Server.
 * Ein `<` ohne passendes `>` wird als Text behandelt (und später maskiert).
 */
/**
 * Ende eines Tags: das erste „>“ außerhalb von Anführungszeichen, gesucht nur in einem kurzen
 * Fenster (damit jedes Tag höchstens konstant viel Arbeit kostet). Sonst gilt das nächste „>“.
 */
function quotedEnd(input: string, from: number, nextGt: number): number {
  const stop = Math.min(input.length, from + QUOTE_WINDOW);
  let quote = '';
  for (let k = from; k < stop; k++) {
    const c = input[k];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return k;
  }
  return nextGt;
}
const QUOTE_WINDOW = 160;

function* tokenize(input: string): Generator<{ tok: string; name?: string }> {
  const len = input.length;
  let gt = -2; // nächstes „>“ ab der aktuellen Stelle; -1 = keins mehr
  const nextGt = (from: number) => {
    if (gt !== -1 && gt < from) gt = input.indexOf('>', from);
    return gt;
  };
  let i = 0;
  while (i < len) {
    if (input[i] !== '<') {
      const j = input.indexOf('<', i);
      const end = j < 0 ? len : j;
      yield { tok: input.slice(i, end) };
      i = end;
      continue;
    }
    const until = (marker: string, from: number) => {
      const k = input.indexOf(marker, from);
      return k < 0 ? len : k + marker.length;
    };
    if (input.startsWith('<!--', i)) {
      const e = until('-->', i + 4);
      yield { tok: input.slice(i, e) };
      i = e;
      continue;
    }
    if (input.startsWith('<![CDATA[', i)) {
      const e = until(']]>', i + 9);
      yield { tok: input.slice(i, e) };
      i = e;
      continue;
    }
    if (input.startsWith('<!', i) || input.startsWith('<?', i)) {
      const g = nextGt(i);
      const e = g < 0 ? len : g + 1;
      yield { tok: input.slice(i, e) };
      i = e;
      continue;
    }
    TAG_START.lastIndex = i;
    const m = TAG_START.exec(input);
    const g = m ? nextGt(i) : -1;
    if (m && g >= 0) {
      const e = quotedEnd(input, TAG_START.lastIndex, g);
      yield { tok: input.slice(i, e + 1), name: m[1] };
      i = e + 1;
      continue;
    }
    yield { tok: '<' };
    i++;
  }
}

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
      if (m) {
        out += m[0];
        i += m[0].length - 1;
      } else out += '&amp;';
    } else out += c;
  }
  return out;
}

/**
 * Bereinigt HTML aus dem Editor. Ergebnis enthält nur Tags aus `ALLOWED`, ohne Attribute
 * (Ausnahme: Checklisten-Klassen). Mit `inline: true` bleiben nur fett, kursiv, unterstrichen
 * und Zeilenumbrüche; Absätze werden zu Zeilenumbrüchen.
 */
export function cleanHtml(input: string, opts: { inline?: boolean } = {}): string {
  if (opts.inline) return cleanInline(input);
  const out: string[] = [];
  const stack: string[] = [];
  let drop: string | null = null;
  for (const t of tokenize(input)) {
    const tok = t.tok;
    const name = t.name?.toLowerCase();
    if (drop) {
      if (name === drop && tok.startsWith('</')) drop = null;
      continue;
    }
    if (tok.startsWith('<!') || tok.startsWith('<?')) continue;
    if (!name) {
      out.push(escapeText(tok));
      continue;
    }
    const closing = tok.startsWith('</');
    if (DROP_WITH_CONTENT.has(name)) {
      if (!closing && !tok.endsWith('/>')) drop = name;
      continue;
    }
    const tag = AS_PARAGRAPH.has(name) ? 'p' : name;
    if (!ALLOWED.has(tag)) continue;
    if (VOID.has(tag)) {
      if (!closing) out.push('<br>');
      continue;
    }
    if (!closing) {
      // Absätze und Überschriften schachteln nicht: offenen Block vorher schließen
      if (/^(p|h2|h3|h6)$/.test(tag)) closeBlocks(out, stack);
      stack.push(tag);
      const cls = KEEP_CLASS[tag];
      out.push(
        cls && tok.length < 2000 && new RegExp(`\\bclass\\s*=\\s*["']?[^"'>]*\\b${cls}\\b`, 'i').test(tok)
          ? `<${tag} class="${cls}">`
          : `<${tag}>`
      );
    } else {
      const at = stack.lastIndexOf(tag);
      if (at < 0) continue;
      while (stack.length > at) out.push(`</${stack.pop()}>`);
    }
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return out
    .join('')
    .replace(/<(p|h2|h3|h6|strong|b|em|i|u|li|ul|ol)(?: class="[a-z]+")?><\/\1>/g, '')
    .trim();
}

function closeBlocks(out: string[], stack: string[]) {
  const at = stack.findIndex((t) => /^(p|h2|h3|h6)$/.test(t));
  if (at < 0) return;
  while (stack.length > at) out.push(`</${stack.pop()}>`);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '' };
/** Wandelt HTML-Entitäten (&amp;, &#228; …) in Zeichen um. */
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
  return decodeEntities(
    html
      .replace(/<br>/g, '\n')
      .replace(/<\/(p|h2|h3|h6|li)>/g, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Offene Fragen stehen im Text in eckigen Klammern, z. B. [Zahl bestätigen] */
export const hasOpenQuestion = (html: string) => /\[[^\]\n]+\]/.test(textOf(html));

/** Inline-Variante: Blöcke werden zu Zeilenumbrüchen, nur fett/kursiv/unterstrichen bleibt */
function cleanInline(input: string): string {
  const flat = cleanHtml(input)
    .replace(/<\/(p|h2|h3|h6|li)>/g, '<br>')
    .replace(/<(p|h2|h3|h6|li|ul|ol)(?: class="[a-z]+")?>|<\/(ul|ol)>/g, '');
  return flat
    .replace(/<\/?([a-z0-9]+)[^>]*>/g, (t, n: string) => (INLINE.has(n) ? t : ''))
    .replace(/(<br>)+$/, '')
    .trim();
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Reiner Text (z. B. alte Beschreibungen) in Absätze */
export function plainToHtml(text: string): string {
  return text
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `<p>${esc(l)}</p>`)
    .join('');
}

/** Sieht der Wert schon wie Editor-HTML aus? */
export const isHtml = (s: string) => /<(p|h2|h3|h6|ul|ol|li|br|b|strong|em|i|u)\b[^>]*>/i.test(s);

/** Beliebigen gespeicherten Wert (alter reiner Text oder HTML) als bereinigtes HTML */
export const toHtml = (s: string) => (isHtml(s) ? cleanHtml(s) : plainToHtml(s));

/**
 * Altes Notiz-Markdown in HTML (einmalig beim Lesen alter Notizen).
 * Unterstützt # Überschriften, **fett**, *kursiv*, - Listen, - [ ] / - [x] Checklisten.
 */
export function mdToHtml(md: string): string {
  const inline = (s: string) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)');
  const out: string[] = [];
  let list: '' | 'ul' | 'todo' = '';
  const close = () => {
    if (list) out.push('</ul>');
    list = '';
  };
  for (const line of md.split('\n')) {
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    const todo = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/);
    const li = line.match(/^\s*[-*]\s+(.*)$/);
    if (todo) {
      if (list !== 'todo') {
        close();
        out.push('<ul class="todo">');
        list = 'todo';
      }
      out.push(todo[1] === ' ' ? `<li>${inline(todo[2])}</li>` : `<li class="done">${inline(todo[2])}</li>`);
      continue;
    }
    if (li) {
      if (list !== 'ul') {
        close();
        out.push('<ul>');
        list = 'ul';
      }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    close();
    if (h) out.push(h[1].length === 1 ? `<h2>${inline(h[2])}</h2>` : `<h3>${inline(h[2])}</h3>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return cleanHtml(out.join(''));
}
