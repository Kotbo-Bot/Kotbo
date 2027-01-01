/**
 * Les mutes et sourdines qu'un propriétaire pose dans son salon temporaire.
 *
 * Discord les pose sur le serveur entier : sans ce registre, ils suivent le
 * membre dans tous les autres vocaux. Seuls ceux du propriétaire sont retenus ;
 * un mute de modérateur est une sanction, que le bot ne lève pas.
 */

export interface MutesDuSalon {
  channelId: string;
  mute?: boolean;
  deaf?: boolean;
}

// shortcut: en mémoire, un redémarrage oublie les mutes en attente ; à persister si cela se voit.
const enAttente = new Map<string, MutesDuSalon>();

const cle = (guildId: string, userId: string): string => `${guildId}:${userId}`;

/**
 * Suit une entrée d'audit `MemberUpdate`. `channelId` n'est donné que si son
 * auteur est le propriétaire du salon temporaire où se trouve la cible.
 * Toute autre main sur le même réglage reprend la main sur lui.
 */
export function noterMutes(
  guildId: string,
  userId: string,
  changes: ReadonlyArray<{ key: string; new?: unknown }>,
  channelId: string | null,
): void {
  const k = cle(guildId, userId);
  for (const { key, new: valeur } of changes) {
    if (key !== 'mute' && key !== 'deaf') continue;
    const entree = enAttente.get(k);
    if (valeur === true && channelId) enAttente.set(k, { ...entree, channelId, [key]: true });
    else if (entree) delete entree[key];
  }
  const reste = enAttente.get(k);
  if (reste && !reste.mute && !reste.deaf) enAttente.delete(k);
}

/**
 * Ce qu'il faut lever quand le membre est dans `channelId`. Rien tant qu'il est
 * dans le salon d'origine, ni hors vocal : Discord refuse d'agir sur un absent,
 * la levée attend sa prochaine connexion.
 */
export function mutesALever(guildId: string, userId: string, channelId: string | null): { mute?: false; deaf?: false } | null {
  const entree = enAttente.get(cle(guildId, userId));
  if (!entree || !channelId || entree.channelId === channelId) return null;
  return { ...(entree.mute ? { mute: false as const } : {}), ...(entree.deaf ? { deaf: false as const } : {}) };
}

export function oublierMutes(guildId: string, userId: string): void {
  enAttente.delete(cle(guildId, userId));
}
