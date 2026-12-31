/**
 * Aller-retour entre le markdown Discord d'un message et ce que montre l'éditeur
 * WYSIWYG : gras, italique, barré, variables `{nom}` et retours à la ligne.
 * Tout le reste reste du texte, échappé.
 */
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

export function toHtml(markdown: string, variables: Record<string, string>): string {
  return markdown
    .replace(/[&<>"]/g, (char) => ESCAPES[char]!)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>')
    .replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(variables, name) ? variableChip(name, variables[name]!) : all))
    .replace(/\n/g, '<br>');
}

export function variableChip(name: string, sample: string): string {
  const safe = sample.replace(/[&<>"]/g, (char) => ESCAPES[char]!);
  return `<span class="ha-var" contenteditable="false" data-var="${name}">${safe}</span>`;
}

const MARKS: Record<string, string> = { B: '**', STRONG: '**', I: '*', EM: '*', S: '~~', STRIKE: '~~' };

export function toMarkdown(node: Node): string {
  if (node.nodeType === 3) return (node.textContent ?? '').replace(/\u00a0/g, ' ');
  const element = node as HTMLElement;
  if (element.dataset?.var) return `{${element.dataset.var}}`;
  if (element.tagName === 'BR') return '\n';
  const inner = Array.from(element.childNodes).map(toMarkdown).join('');
  const mark = MARKS[element.tagName];
  if (mark) return inner.trim() ? mark + inner + mark : inner;
  return element.tagName === 'DIV' && element.previousSibling ? `\n${inner}` : inner;
}
