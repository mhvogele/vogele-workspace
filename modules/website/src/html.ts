/**
 * Texte der Website-Blöcke sind HTML aus dem Editor. Bereinigen und Hilfen kommen aus dem
 * SDK (gilt für alle Module gleich); hier nur der Markdown-Export.
 */
import { decodeEntities } from '@vw/sdk/html';

export { ALLOWED, cleanHtml, decodeEntities, textOf, hasOpenQuestion } from '@vw/sdk/html';

/** Bereinigtes HTML in Markdown (für den Export) */
export function toMarkdown(html: string): string {
  let s = html
    .replace(/<h2>/g, '\n## ')
    .replace(/<h3>/g, '\n### ')
    .replace(/<h6>/g, '\n')
    .replace(/<\/(h2|h3)>/g, '\n\n')
    .replace(/<\/h6>/g, '\n')
    .replace(/<(strong|b)>/g, '**')
    .replace(/<\/(strong|b)>/g, '**')
    .replace(/<(em|i)>/g, '*')
    .replace(/<\/(em|i)>/g, '*')
    .replace(/<\/?u>/g, '')
    .replace(/<ul class="todo">([\s\S]*?)<\/ul>/g, (_, inner: string) =>
      inner.replace(/<li class="done">/g, '- [x] ').replace(/<li>/g, '- [ ] ')
    )
    .replace(/<li>/g, '- ')
    .replace(/<\/li>/g, '\n')
    .replace(/<\/?(ul|ol)>/g, '\n')
    .replace(/<br>/g, '  \n')
    .replace(/<p>/g, '')
    .replace(/<\/p>/g, '\n\n');
  s = decodeEntities(s.replace(/<[^>]+>/g, ''));
  return s
    .replace(/[ \t]+\n/g, (m) => (m.startsWith('  ') ? '  \n' : '\n'))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
