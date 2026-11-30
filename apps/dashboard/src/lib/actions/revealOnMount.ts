/**
 * Ramène dans la vue un panneau qui apparaît loin du bouton qui l'a ouvert
 * (ex. galerie de modèles en haut de page, ouverte depuis un état vide en bas).
 * Attend une frame pour que le panneau soit rendu avant de défiler.
 */
export function revealOnMount(node: HTMLElement) {
  requestAnimationFrame(() => node.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}
