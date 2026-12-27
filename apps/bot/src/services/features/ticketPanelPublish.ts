import { DiscordAPIError, RESTJSONErrorCodes, type Message, type MessageCreateOptions, type TextChannel } from 'discord.js';
import { logger } from '../../utils/logger.js';
import { UserFacingError } from '../../utils/userFacingError.js';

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

/** Discord refuse plus de 25 options dans un menu, et 40 composants par message. */
const MAX_PANEL_TYPES = 25;
/** Enveloppe : l'emoji par défaut d'un type de ticket. */
export const FALLBACK_EMOJI = '\u{1F4E9}';
const MAX_URL_LENGTH = 2048;

/** Coupe sans laisser une moitié d'emoji en fin de texte, que Discord refuserait. */
export function clipText(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

/** Adresse d'image utilisable, ou `null` : une seule adresse mal formée fait refuser tout l'envoi. */
export function panelMediaUrl(value: string | null | undefined): string | null {
  const url = value?.trim() ?? '';
  return url.length <= MAX_URL_LENGTH && /^https?:\/\/\S+$/i.test(url) && URL.canParse(url) ? url : null;
}

/** Types affichables : un identifiant en double ferait refuser tout le panneau. */
export function panelTypes<T extends { id: string }>(types: readonly T[]): T[] {
  const unique = [...types.reduce((byId, type) => (byId.has(type.id) ? byId : byId.set(type.id, type)), new Map<string, T>()).values()];
  if (unique.length > MAX_PANEL_TYPES) {
    throw new UserFacingError('Un panneau affiche 25 types de tickets au maximum.');
  }
  return unique;
}

type Refusal = { path: string[]; code: string };
type JsonNode = { [key: string]: JsonNode | undefined };

function collectRefusals(node: unknown, path: string[] = []): Refusal[] {
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) => (key === '_errors' && Array.isArray(value)
    ? value.map((entry) => ({ path, code: String((entry as { code?: unknown } | null)?.code ?? '') }))
    : collectRefusals(value, [...path, key])));
}

/** Champs que Discord désigne dans son refus ; vide pour toute autre erreur. */
function refusedFields(err: unknown): Refusal[] {
  if (!(err instanceof DiscordAPIError) || err.code !== RESTJSONErrorCodes.InvalidFormBodyOrContentType) return [];
  return collectRefusals((err.rawError as { errors?: unknown }).errors);
}

/** Charge où les emojis refusés sont remplacés, ou `null` s'il n'y en a plus à remplacer. */
function withoutRefusedEmojis(payload: MessageCreateOptions, refusals: Refusal[]): MessageCreateOptions | null {
  const root = JSON.parse(JSON.stringify({ components: payload.components ?? [] })) as JsonNode;
  let replaced = false;
  for (const { path } of refusals) {
    const at = path.indexOf('emoji');
    if (at === -1) continue;
    const owner = path.slice(0, at).reduce<JsonNode | undefined>((node, key) => node?.[key], root);
    const emoji = owner?.emoji as { name?: unknown } | undefined;
    if (!owner || !emoji || emoji.name === FALLBACK_EMOJI) continue;
    owner.emoji = { name: FALLBACK_EMOJI } as unknown as JsonNode;
    replaced = true;
  }
  return replaced ? { ...payload, components: root.components as unknown as MessageCreateOptions['components'] } : null;
}

function refusalError(refusals: Refusal[], cause: unknown): UserFacingError {
  const { path, code } = refusals[0];
  const field = path.join('.');
  if (path.includes('media') || path.includes('url')) {
    return new UserFacingError("Discord refuse une image du panneau : vérifie que son lien mène bien à une image publique.", { cause });
  }
  if (path.includes('content') || code.includes('LENGTH')) {
    return new UserFacingError(`Un texte du panneau est vide ou trop long pour Discord (${field}).`, { cause });
  }
  return new UserFacingError(`Discord refuse un élément du panneau (${field}, ${code}).`, { cause });
}

/**
 * Envoie un panneau. Un emoji supprimé du serveur ou étranger au bot suffit à
 * faire refuser tout le message : il est remplacé et l'envoi repart. Tout autre
 * refus nomme le champ en cause.
 */
export async function sendPanelMessage<T>(
  channel: { send: (payload: MessageCreateOptions) => Promise<T> },
  payload: MessageCreateOptions,
): Promise<T> {
  let current = payload;
  for (;;) {
    try {
      return await channel.send(current);
    } catch (err) {
      const refusals = refusedFields(err);
      if (refusals.length === 0) throw err;
      const repaired = withoutRefusedEmojis(current, refusals);
      const fields = refusals.map(({ path, code }) => `${path.join('.')} [${code}]`).join(', ');
      logger.warn('Ticket', `Panneau refusé par Discord${repaired ? ', emojis remplacés' : ''} : ${fields}`);
      if (!repaired) throw refusalError(refusals, err);
      current = repaired;
    }
  }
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
  const sent = await sendPanelMessage(channel, payload);
  const previous = await channel.messages.fetch({ limit: SCAN, before: sent.id }).catch(() => null);
  if (!previous) return 0;

  let removed = 0;
  for (const message of previous.values()) {
    if (!isGeneralPanel(message, channel.client.user.id, typePanelIds)) continue;
    if (await message.delete().then(() => true, () => false)) removed += 1;
  }
  return removed;
}
