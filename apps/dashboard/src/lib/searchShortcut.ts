/**
 * Ctrl/Cmd + F met le focus sur la recherche de l'onglet affiché (au lieu de celle du navigateur).
 * Sans effet quand le champ est déjà focalisé ou qu'une fenêtre est ouverte : le navigateur reprend la main.
 */
export function focusSearchOnShortcut(event: KeyboardEvent, input: HTMLInputElement | null | undefined): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f') return false;
  if (!input || document.activeElement === input || document.querySelector('[role="dialog"][aria-modal="true"]')) return false;
  event.preventDefault();
  input.focus();
  input.select();
  return true;
}
