// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../src';

describe('Markdown', () => {
  it('setzt einfache Auszeichnung um', () => {
    const { container } = render(<Markdown text={'# Titel\n\n**fett** und *kursiv*\n- eins\n- zwei'} />);
    expect(container.querySelector('h3')?.textContent).toBe('Titel');
    expect(container.querySelector('strong')?.textContent).toBe('fett');
    expect(container.querySelectorAll('li')).toHaveLength(2);
  });

  it('lässt kein HTML durch', () => {
    const { container } = render(<Markdown text={'<img src=x onerror=alert(1)> [x](javascript:alert(1))'} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('<img');
  });

  it('erlaubt nur http(s)-Links und öffnet sie sicher', () => {
    const { container } = render(<Markdown text={'[VOGELE](https://vogele.io)'} />);
    const a = container.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://vogele.io');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('lässt keine Attribute über Anführungszeichen in Links einschleusen', () => {
    const { container } = render(<Markdown text={'[x](https://a.de/"onmouseover="alert(1))'} />);
    const a = container.querySelector('a');
    expect(a?.getAttribute('onmouseover') ?? null).toBeNull();
    expect(container.querySelector('[onmouseover]')).toBeNull();
  });
});
