/**
 * Réactions emoji sur les slides du Wrapped serveur. Un membre pose au plus une fois chaque emoji de la liste
 * blanche sur une slide (idempotent). Les compteurs sont agrégés, jamais nominatifs ; seul le demandeur voit ce
 * qu'il a posé. Écriture réservée aux membres du serveur, verrou de publication ouvert, statistiques actives.
 */
import type { Client } from 'discord.js';
import {
  WRAPPED_REACTION_EMOJIS,
  WRAPPED_SLIDE_PRIORITY,
  type WrappedReactionEmoji,
  type WrappedReactionsResponse,
} from '@kotbo/contracts';
import prisma from '../../utils/db.js';
import { WrappedError } from './wrappedContext.js';
import { assertGuildId, isGuildMember } from './wrappedReads.js';
import { getGuildSetting } from './wrappedService.js';
import { publicationState } from './wrappedPolicy.js';

const EMOJIS: readonly string[] = WRAPPED_REACTION_EMOJIS;
const SLIDES: readonly string[] = Object.keys(WRAPPED_SLIDE_PRIORITY.server);

/** Valide le corps d'une écriture : `slideId` d'une slide serveur connue, emoji de la liste blanche. */
export function parseReactionBody(body: unknown): { slideId: string; emoji: WrappedReactionEmoji } {
  const { slideId, emoji } = (body ?? {}) as Record<string, unknown>;
  if (typeof slideId !== 'string' || !SLIDES.includes(slideId)) throw new WrappedError(400, 'Slide inconnue.');
  if (typeof emoji !== 'string' || !EMOJIS.includes(emoji)) throw new WrappedError(400, 'Réaction non autorisée.');
  return { slideId, emoji: emoji as WrappedReactionEmoji };
}

async function requireAccess(
  client: Client,
  opts: { viewerId: string; guildId: string; isBotAdmin: boolean; write: boolean; now?: Date },
): Promise<void> {
  assertGuildId(opts.guildId);
  const setting = await getGuildSetting(opts.guildId);
  if (!publicationState({ now: opts.now ?? new Date(), isBotAdmin: opts.isBotAdmin, lockOverride: setting.lockOverride }).open) {
    throw new WrappedError(403, 'Le Wrapped n’est pas encore ouvert.');
  }
  const member = await isGuildMember(client, opts.guildId, opts.viewerId);
  // Un admin Kotbo peut lire sans être membre, jamais écrire.
  if (!member && (opts.write || !opts.isBotAdmin)) throw new WrappedError(404, 'Serveur introuvable.');
  const guild = await prisma.guild.findUnique({ where: { id: opts.guildId }, select: { analyticsEnabled: true } });
  if (!guild?.analyticsEnabled) throw new WrappedError(403, 'Les statistiques sont désactivées sur ce serveur.');
}

async function summarize(guildId: string, userId: string): Promise<WrappedReactionsResponse> {
  const [grouped, mine] = await Promise.all([
    prisma.wrappedSlideReaction.groupBy({ by: ['slideId', 'emoji'], where: { guildId }, _count: { _all: true } }),
    prisma.wrappedSlideReaction.findMany({ where: { guildId, userId }, select: { slideId: true, emoji: true } }),
  ]);
  const counts: WrappedReactionsResponse['counts'] = {};
  for (const row of grouped) {
    if (!EMOJIS.includes(row.emoji)) continue;
    (counts[row.slideId] ??= {})[row.emoji as WrappedReactionEmoji] = row._count._all;
  }
  const own: WrappedReactionsResponse['mine'] = {};
  for (const row of mine) if (EMOJIS.includes(row.emoji)) (own[row.slideId] ??= []).push(row.emoji as WrappedReactionEmoji);
  return { emojis: WRAPPED_REACTION_EMOJIS, counts, mine: own };
}

export async function readReactions(
  client: Client,
  opts: { viewerId: string; guildId: string; isBotAdmin: boolean; now?: Date },
): Promise<WrappedReactionsResponse> {
  await requireAccess(client, { ...opts, write: false });
  return summarize(opts.guildId, opts.viewerId);
}

export async function setReaction(
  client: Client,
  opts: { viewerId: string; guildId: string; isBotAdmin: boolean; slideId: string; emoji: WrappedReactionEmoji; present: boolean; now?: Date },
): Promise<WrappedReactionsResponse> {
  await requireAccess(client, { ...opts, write: true });
  const key = { guildId: opts.guildId, slideId: opts.slideId, emoji: opts.emoji, userId: opts.viewerId };
  if (opts.present) await prisma.wrappedSlideReaction.createMany({ data: [key], skipDuplicates: true });
  else await prisma.wrappedSlideReaction.deleteMany({ where: key });
  return summarize(opts.guildId, opts.viewerId);
}
