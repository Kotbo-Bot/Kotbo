import { describe, expect, test } from 'bun:test';
import { toHtml, toMarkdown } from './messageFormat';

const text = (value: string) => ({ nodeType: 3, textContent: value }) as unknown as Node;
const el = (tagName: string, children: Node[], data: Record<string, string> = {}, previousSibling: unknown = null) =>
  ({ nodeType: 1, tagName, childNodes: children, dataset: data, previousSibling }) as unknown as Node;

describe('éditeur de message HelloAsso', () => {
  test('le markdown devient du HTML échappé', () => {
    const html = toHtml('<img> **gras** {membre} {inconnu}', { membre: '@camille' });
    expect(html).toContain('&lt;img&gt;');
    expect(html).toContain('<b>gras</b>');
    expect(html).toContain('data-var="membre">@camille</span>');
    expect(html).toContain('{inconnu}');
  });

  test('le contenu édité redevient du markdown', () => {
    const tree = el('DIV', [text('Merci '), el('SPAN', [text('@camille')], { var: 'membre' }), el('BR', []), el('B', [text('fort')])]);
    expect(toMarkdown(tree)).toBe('Merci {membre}\n**fort**');
  });
});
