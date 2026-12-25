/**
 * Clavier d'un `role="menu"` : focus sur le premier choix à l'ouverture,
 * flèches, Début et Fin entre les choix, Échap pour fermer et revenir au bouton.
 */
export function menuKeys(node: HTMLElement, onClose: () => void) {
  let close = onClose;
  const trigger = document.activeElement as HTMLElement | null;
  const items = () => [...node.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')];

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      trigger?.focus();
      return;
    }
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at <= 0 ? all.length : at) - 1,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (next === undefined || all.length === 0) return;
    event.preventDefault();
    all[next].focus();
  }

  node.addEventListener('keydown', onKeydown);
  items()[0]?.focus();
  return {
    update(next: () => void) {
      close = next;
    },
    destroy() {
      node.removeEventListener('keydown', onKeydown);
    },
  };
}
