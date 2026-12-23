import type { Message, MessageCreateOptions, TextChannel } from 'discord.js';

const OPEN_PREFIX = 'ticket:open_modal:';
const SELECT_ID = 'ticket:select_type';
const SCAN = 50;

/** Total des textes accepté par Discord dans un message en Components V2. */
const V2_TEXT_LIMIT = 4000;
/** Mise en forme ajoutée par `embedToV2` : dièses, gras, emoji de titre. */
const V2_MARKUP_MARGIN = 100;

/** Longueur permise pour la description, une fois comptés les autres textes du panneau. */
export function panelDescriptionRoom(otherTexts: Array<string | null | undefined>): number {
  return V2_TEXT_LIMIT - V2_MARKUP_MARGIN - otherTexts.reduce((total, text) => total + (text?.length ?? 0), 0);
}

type ComponentNode = { customId?: string | null; components?: readonly unknown[] };

function customIdsOf(components: readonly unknown[]): string[] {
  return (components as ComponentNode[]).flatMap((node) => [
    ...(node.customId ? [node.customId] : []),
    ...customIdsOf(node.components ?? []),
  ]);
}

/** Panneau général publié par Kotbo, à l'exclusion des panneaux réservés à un type. */
function isGeneralPanel(message: Message, botId: string, typePanelIds: ReadonlySet<string>): boolean {
  if (message.author.id !== botId) return false;
  const ids = customIdsOf(message.components);
  if (ids.length === 1 && ids[0].startsWith(OPEN_PREFIX) && typePanelIds.has(ids[0].slice(OPEN_PREFIX.length))) return false;
  return ids.some((id) => id === SELECT_ID || id.startsWith(OPEN_PREFIX));
}

/**
 * Publie le panneau général, puis retire celui qu'il remplace. Rend le nombre
 * de panneaux retirés.
 *
 * L'envoi passe d'abord : s'il échoue, le salon garde son panneau. Seuls les
 * panneaux de tickets de Kotbo sont retirés ; ceux des autres bots et ses
 * propres messages à boutons (auto-rôles, etc.) ne lui appartiennent pas ou
 * servent encore.
 */
export async function publishTicketPanel(
  channel: TextChannel,
  payload: MessageCreateOptions,
  typePanelIds: ReadonlySet<string>,
): Promise<number> {
  const sent = await channel.send(payload);
  const previous = await channel.messages.fetch({ limit: SCAN, before: sent.id }).catch(() => null);
  if (!previous) return 0;

  let removed = 0;
  for (const message of previous.values()) {
    if (!isGeneralPanel(message, channel.client.user.id, typePanelIds)) continue;
    if (await message.delete().then(() => true, () => false)) removed += 1;
  }
  return removed;
}
