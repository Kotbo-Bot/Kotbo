/**
 * Apparence propre à un type de ticket : elle vaut pour son panneau d'ouverture
 * et pour son message d'accueil. Un champ vide reprend le réglage du serveur.
 */
export interface TicketTypeLook {
  embedColor: string | null;
  embedThumbnail: string | null;
  embedImage: string | null;
  embedFooter: string | null;
}

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Discord refuse tout l'envoi sur une adresse mal formée : elle est écartée ici. */
function imageUrl(value: unknown): string | null {
  const url = trimmed(value);
  return url.length <= 500 && /^https:\/\/\S+$/.test(url) ? url : null;
}

export function ticketTypeLook(item: Record<string, unknown>): TicketTypeLook {
  const color = trimmed(item.embedColor);
  return {
    embedColor: /^#[0-9a-f]{6}$/i.test(color) ? color : null,
    embedThumbnail: imageUrl(item.embedThumbnail),
    embedImage: imageUrl(item.embedImage),
    embedFooter: trimmed(item.embedFooter).slice(0, 2048) || null,
  };
}
