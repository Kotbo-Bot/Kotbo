/**
 * Reconnaît un ticket ouvert par un autre bot à partir de ce que Discord en
 * garde : nom du salon, catégorie, sujet, permissions et messages (embeds
 * compris). Fichier pur, l'appelant fait les lectures Discord.
 */

export interface ScannedMessage {
  authorId: string;
  bot: boolean;
  at: Date;
  /** Contenu, textes d'embeds et blocs texte des composants. Jamais les libellés de boutons. */
  text: string;
  /** Membres mentionnés dans le contenu (les embeds sont relus depuis `text`). */
  mentions: string[];
}

export interface ChannelFacts {
  name: string;
  categoryName: string | null;
  topic: string | null;
  /** Fil archivé ou verrouillé. */
  archived: boolean;
  /** Membres (pas les rôles) autorisés à voir le salon, hors bots. */
  memberOverwrites: string[];
  /** Premiers messages, du plus ancien au plus récent. */
  first: ScannedMessage[];
  /** Derniers messages, du plus ancien au plus récent. */
  last: ScannedMessage[];
  /** Identifiants qui ne peuvent pas être un auteur : bots, salons, rôles, serveur. */
  excludedIds: Set<string>;
}

export type OpenerSource = 'topic' | 'message' | 'permission' | 'firstMessage';

export interface DetectedTicket {
  status: 'OPEN' | 'CLAIMED' | 'CLOSED';
  openerId: string;
  openerSource: OpenerSource;
  /** Faux quand seul un indice faible désigne le ticket : proposé, pas coché. */
  confident: boolean;
  claimedById: string | null;
  closedById: string | null;
  closedAt: Date | null;
  description: string;
  botId: string | null;
  firstResponseAt: Date | null;
  firstResponderId: string | null;
  lastMemberMessageAt: Date | null;
  lastStaffMessageAt: Date | null;
}

/** Minuscules sans accents : « Fermé » et « ferme » se lisent pareil. */
export function foldText(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

const TICKET_NAME = /(^|[^a-z])(ticket|closed|claimed|ferme)s?([-_・│| ]|\d|$)/;
const CLOSED_NAME = /(^|[^a-z])(closed|ferme)s?([-_・│| ]|\d|$)/;
/** Salons de service d'un bot de tickets, qui ne sont pas des tickets. */
const SERVICE_NAME = /(log|transcript|panel|create|open-a|ouvrir|creer|creation)/;
const TICKET_CATEGORY = /(ticket|support)/;
const CLOSED_CATEGORY = /(closed|ferme|archive|clotur|\bclos\b)/;

const REOPENED = /re-?opened|(rouvert|reouvert) par|ticket (rouvert|reouvert)/;
const CLOSED = /closed by|ticket (has been |was |is |is now )?closed|ticket (a ete )?(ferme|cloture)|(ferme|cloture) par/;
const UNCLAIMED = /unclaimed|released (this|the) ticket|n'est plus pris en charge/;
const CLAIMED = /claimed by|has claimed|ticket claimed|pris en charge par|reclame par|s'occupe (de )?(ce|votre) ticket/;

const MENTION = /<@!?(\d{17,20})>/g;
const SNOWFLAKE = /\b\d{17,20}\b/g;

/** Vaut-il la peine de lire les messages de ce salon ? Ne coûte aucun appel. */
export function looksLikeTicket(name: string, categoryName: string | null, topic: string | null): boolean {
  const folded = foldText(name);
  if (SERVICE_NAME.test(folded)) return false;
  return TICKET_NAME.test(folded)
    || TICKET_CATEGORY.test(foldText(categoryName ?? ''))
    || foldText(topic ?? '').includes('ticket');
}

function mentionsOf(message: ScannedMessage, excluded: Set<string>): string[] {
  const inText = [...message.text.matchAll(MENTION)].map((match) => match[1]);
  return [...new Set([...message.mentions, ...inText])].filter((id) => !excluded.has(id));
}

function findOpener(facts: ChannelFacts): { id: string; source: OpenerSource } | null {
  const fromTopic = (facts.topic?.match(SNOWFLAKE) ?? []).find((id) => !facts.excludedIds.has(id));
  if (fromTopic) return { id: fromTopic, source: 'topic' };

  for (const message of facts.first) {
    if (!message.bot) continue;
    const [id] = mentionsOf(message, facts.excludedIds);
    if (id) return { id, source: 'message' };
  }

  // Plusieurs membres autorisés (ajouts à la main) : on ne devine pas lequel a ouvert.
  if (facts.memberOverwrites.length === 1) return { id: facts.memberOverwrites[0], source: 'permission' };

  const human = facts.first.find((message) => !message.bot);
  return human ? { id: human.authorId, source: 'firstMessage' } : null;
}

/**
 * `forced` : le salon vient d'une catégorie désignée par l'administrateur, il
 * n'a plus besoin de ressembler à un ticket. L'auteur reste obligatoire.
 */
export function detectTicket(facts: ChannelFacts, forced = false): DetectedTicket | null {
  const name = foldText(facts.name);
  const category = foldText(facts.categoryName ?? '');
  const welcome = facts.first.find((m) => m.bot && foldText(m.text).includes('ticket'));
  const nameMatches = TICKET_NAME.test(name) && !SERVICE_NAME.test(name);
  const categoryMatches = TICKET_CATEGORY.test(category) && !SERVICE_NAME.test(name);
  if (!forced && !nameMatches && !welcome && !categoryMatches) return null;

  const opener = findOpener(facts);
  if (!opener) return null;

  // Les deux fenêtres se recouvrent sur un salon court : l'ordre chronologique suffit.
  const messages = [...facts.first, ...facts.last].sort((a, b) => a.at.getTime() - b.at.getTime());

  let closed: boolean | null = null;
  let closedById: string | null = null;
  let closedAt: Date | null = null;
  let claimedById: string | null = null;
  let firstResponse: ScannedMessage | null = null;
  let lastMember: Date | null = null;
  let lastStaff: Date | null = null;

  for (const message of messages) {
    if (!message.bot) {
      if (message.authorId === opener.id) lastMember = message.at;
      else {
        firstResponse ??= message;
        lastStaff = message.at;
      }
      continue;
    }
    const text = foldText(message.text).replace(/[*_`~]/g, '');
    if (REOPENED.test(text)) {
      closed = false;
      closedById = null;
      closedAt = null;
    } else if (CLOSED.test(text)) {
      closed = true;
      closedById = mentionsOf(message, facts.excludedIds)[0] ?? null;
      closedAt = message.at;
    } else if (UNCLAIMED.test(text)) {
      claimedById = null;
    } else if (CLAIMED.test(text)) {
      claimedById = mentionsOf(message, facts.excludedIds)[0] ?? claimedById;
    }
  }

  // Un message du bot fait foi ; à défaut, le nom, la catégorie ou le fil archivé.
  const isClosed = closed ?? (facts.archived || CLOSED_NAME.test(name) || CLOSED_CATEGORY.test(category));

  return {
    status: isClosed ? 'CLOSED' : claimedById ? 'CLAIMED' : 'OPEN',
    openerId: opener.id,
    openerSource: opener.source,
    confident: opener.source !== 'firstMessage' && (nameMatches || !!welcome),
    claimedById,
    closedById: isClosed ? closedById : null,
    closedAt: isClosed ? closedAt ?? messages.at(-1)?.at ?? null : null,
    description: (welcome?.text ?? facts.first.find((m) => m.authorId === opener.id)?.text ?? '').trim().slice(0, 1000),
    botId: welcome?.authorId ?? facts.first.find((m) => m.bot)?.authorId ?? null,
    firstResponseAt: firstResponse?.at ?? null,
    firstResponderId: firstResponse?.authorId ?? null,
    lastMemberMessageAt: lastMember,
    lastStaffMessageAt: lastStaff,
  };
}
