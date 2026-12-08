/**
 * Surligne un mot dans un bloc déjà rendu (messages Discord de @arcscord), sans
 * toucher au DOM : l'API CSS Custom Highlight peint des `Range` (style
 * `::highlight(tkr-hit)` dans app.css). Sans cette API le texte reste lisible,
 * simplement non surligné.
 */
const HIGHLIGHT_NAME = 'tkr-hit';

/** Plages [début, fin[ de chaque occurrence de `query` dans `text`, sans tenir compte de la casse. */
export function findOffsets(text: string, query: string): Array<[number, number]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  // shortcut: une lettre dont la minuscule change de longueur (« İ ») décale la plage, rien de courant en français.
  const haystack = text.toLowerCase();
  const found: Array<[number, number]> = [];
  for (let from = haystack.indexOf(needle); from !== -1; from = haystack.indexOf(needle, from + needle.length)) {
    found.push([from, from + needle.length]);
  }
  return found;
}

/** Plusieurs blocs (liste de résultats) partagent un seul surlignage : on les regroupe ici. */
const registry = new Map<HTMLElement, Range[]>();

function paint() {
  const highlights = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined)?.highlights;
  if (!highlights || typeof Highlight === 'undefined') return;
  const ranges = [...registry.values()].flat();
  if (ranges.length === 0) highlights.delete(HIGHLIGHT_NAME);
  else highlights.set(HIGHLIGHT_NAME, new Highlight(...ranges));
}

function rangesIn(root: HTMLElement, query: string): Range[] {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const [start, end] of findOffsets(node.textContent ?? '', query)) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      ranges.push(range);
    }
  }
  return ranges;
}

export function searchHighlight(node: HTMLElement, query: string) {
  let current = query;
  let frame = 0;
  const run = () => {
    frame = 0;
    registry.set(node, rangesIn(node, current));
    paint();
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(run);
  };
  // La lib rend ses messages après coup (Markdown, images) : on repasse à chaque changement.
  const observer = new MutationObserver(schedule);
  observer.observe(node, { childList: true, subtree: true, characterData: true });
  schedule();
  return {
    update(next: string) {
      current = next;
      schedule();
    },
    destroy() {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      registry.delete(node);
      paint();
    },
  };
}
