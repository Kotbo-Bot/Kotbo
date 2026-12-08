/**
 * Replie une barre d'outils seulement quand elle déborde : d'abord la recherche
 * (`is-search-tight`), puis les libellés (`is-tight`).
 */
export function fitRibbon(node: HTMLElement) {
  const overflows = () => node.scrollWidth > node.clientWidth;
  function fit() {
    node.classList.remove('is-search-tight', 'is-tight');
    if (overflows()) node.classList.add('is-search-tight');
    if (overflows()) node.classList.add('is-tight');
  }
  const resize = new ResizeObserver(fit);
  resize.observe(node);
  const content = new MutationObserver(fit);
  content.observe(node, { childList: true, subtree: true, characterData: true });
  void document.fonts?.ready.then(fit);
  return {
    destroy() {
      resize.disconnect();
      content.disconnect();
    },
  };
}
