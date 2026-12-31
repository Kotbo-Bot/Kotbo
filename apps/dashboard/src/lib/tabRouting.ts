import { router } from 'tinro';
import { appPathname } from './demo/mode';

/**
 * `pathname` est explicite pour les appelants qui doivent recalculer a chaque
 * navigation : lu par defaut sur `window.location` (prefixe `/demo` retire),
 * il echappe alors au suivi de Svelte, et l'onglet reste fige sur celui
 * d'origine pendant que l'URL, elle, change bien. Passer `$router.path` rend
 * la dependance visible et suivie.
 */
export function resolveTabFromUrl(
  basePath: string,
  validTabs: readonly string[],
  defaultTab: string,
  pathname: string = appPathname(),
): string {
  const prefix = basePath + '/';
  if (pathname.startsWith(prefix)) {
    const rawSegment = pathname.slice(prefix.length).split('/')[0];
    if (rawSegment) {
      // Le segment est encode par `gotoTab` : le decoder ici est le pendant
      // obligatoire. Une sequence de pourcentage invalide (URL tapee ou
      // tronquee a la main) ne doit jamais faire planter la navigation,
      // seulement retomber sur l'onglet par defaut.
      let segment: string;
      try {
        segment = decodeURIComponent(rawSegment);
      } catch {
        return defaultTab;
      }
      if ((validTabs as readonly string[]).includes(segment)) return segment;
    }
  }
  return defaultTab;
}

export function gotoTab(basePath: string, tab: string, defaultTab: string): void {
  // Encode : un libelle d'onglet accentue ou avec espace doit survivre a
  // l'aller-retour par l'URL. `resolveTabFromUrl` fait le decodage symetrique.
  router.goto(tab === defaultTab ? basePath : `${basePath}/${encodeURIComponent(tab)}`);
}

/**
 * Onglet ouvert d'une page dont la barre vient de `pageTabItems` : celui de
 * l'adresse s'il est affiche, sinon le premier. Un onglet qu'un role ne voit
 * pas ne s'ouvre donc pas en tapant son adresse. `path` est `$router.path`, ce
 * qui rend le suivi visible pour Svelte.
 */
export function activePageTab(basePath: string, items: readonly { id: string }[], path: string): string {
  return resolveTabFromUrl(basePath, items.map((item) => item.id), items[0]?.id ?? '', path);
}

/** Ouvre un onglet de la page, sans empiler deux fois la meme adresse dans l'historique. */
export function openPageTab(basePath: string, items: readonly { id: string }[], tab: string): void {
  if (activePageTab(basePath, items, appPathname()) === tab) return;
  gotoTab(basePath, tab, items[0]?.id ?? '');
}
