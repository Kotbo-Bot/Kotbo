/** Rangement des onglets d'une fiche en quelques groupes, sans menu « Plus ». */
export type FicheTab = { id: string; label: string; badge?: number };
export type GroupSpec = { id: string; label: string; tabs: readonly string[] };
export type FicheGroup = { id: string; label: string; tabs: FicheTab[] };

/**
 * L'ordre des onglets (et leur absence, quand la disposition par rôle les
 * masque) est respecté dans chaque groupe ; un onglet non classé rejoint le
 * dernier groupe, un groupe vide disparaît.
 */
export function groupTabs(tabs: readonly FicheTab[], spec: readonly GroupSpec[]): FicheGroup[] {
  const placed = new Set(spec.flatMap((group) => group.tabs));
  return spec
    .map((group, index) => ({
      id: group.id,
      label: group.label,
      tabs: tabs.filter((tab) => group.tabs.includes(tab.id) || (index === spec.length - 1 && !placed.has(tab.id))),
    }))
    .filter((group) => group.tabs.length > 0);
}

/** Les onglets dans l'ordre où le balayage les parcourt. */
export function flatTabs(groups: readonly FicheGroup[]): FicheTab[] {
  return groups.flatMap((group) => group.tabs);
}
