/**
 * Regroupement des salons pour le sélecteur : un groupe par catégorie Discord,
 * puis les salons sans catégorie, puis les vocaux dans un groupe à part.
 * Fonction pure, testée sans DOM.
 */
export interface SelectChannel {
  id: string;
  name: string;
  type?: string;
  /** Catégorie Discord ; absente tant que l'état du serveur ne la fournit pas. */
  parentId?: string | null;
}

export interface ChannelGroup {
  key: string;
  title: string;
  items: SelectChannel[];
}

/** Insensible à la casse et aux accents (« securite » trouve « sécurité »). */
export function foldText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Les vocaux n'ont pas de dièse devant leur nom. */
export function channelGlyph(type?: string): string {
  return type === 'voice' ? '' : '#';
}

export function groupChannels(
  channels: SelectChannel[],
  categories: Array<{ id: string; name: string }>,
  query: string,
  labels: { uncategorized: string; voice: string },
  exclude: ReadonlySet<string> = new Set(),
): ChannelGroup[] {
  const needle = foldText(query.trim());
  const visible = channels.filter((c) => !exclude.has(c.id) && (!needle || foldText(c.name).includes(needle)));
  const text = visible.filter((c) => c.type !== 'voice');
  const voice = visible.filter((c) => c.type === 'voice');
  const known = new Set(categories.map((c) => c.id));

  const groups: ChannelGroup[] = categories.map((category) => ({
    key: category.id,
    title: category.name,
    items: text.filter((c) => c.parentId === category.id),
  }));
  const loose = text.filter((c) => !c.parentId || !known.has(c.parentId));
  // Sans aucune catégorie connue, un titre « Sans catégorie » serait trompeur : le groupe n'a pas de titre.
  groups.push({ key: '_loose', title: categories.length > 0 ? labels.uncategorized : '', items: loose });
  groups.push({ key: '_voice', title: labels.voice, items: voice });
  return groups.filter((g) => g.items.length > 0);
}
