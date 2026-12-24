/**
 * Base de connaissances des tickets : articles rédigés une fois, postés par le
 * staff (`/kb`) ou proposés au membre avant qu'il n'ouvre un ticket.
 *
 * La mise en correspondance est volontairement simple et sans IA : un mot-clé
 * présent dans le texte du membre, ou à défaut plusieurs mots du titre. Le
 * résultat est une suggestion, jamais une réponse automatique.
 */
import type { TicketKbArticle } from '@prisma/client';
import crypto from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { cache } from '../../utils/cache.js';
import prisma from '../../utils/db.js';
import { COLORS } from '../../utils/embeds.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

export const KB_TITLE_MAX = 100;
export const KB_CONTENT_MAX = 3500;
export const KB_MAX_KEYWORDS = 30;
export const KB_SUGGESTIONS_MAX = 3;
/** Un mot-clé compte pour 3 ; un mot du titre pour 1. Il faut au moins 3 pour proposer. */
const KEYWORD_POINTS = 3;
const MIN_SCORE = 3;
const MIN_TITLE_WORD = 4;

export type KbArticleData = {
  title: string;
  category: string | null;
  content: string;
  keywords: string[];
  ticketTypeIds: string[];
  enabled: boolean;
  position: number;
};

export function normalizeKbText(text: string): string {
  return (text || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();
}

/**
 * Valide un article venu du dashboard ou de l'API : mêmes bornes partout.
 * `base` complète un article existant, pour qu'un PATCH partiel ne l'efface pas.
 */
export function parseKbArticleInput(
  body: Record<string, unknown>,
  base: Partial<KbArticleData> = {},
): { data: KbArticleData } | { error: string } {
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
  const list = (value: unknown, max: number, each: number) =>
    Array.isArray(value)
      ? [...new Set(value.filter((v): v is string => typeof v === 'string').map((v) => v.trim().slice(0, each)).filter(Boolean))].slice(0, max)
      : undefined;

  const title = body.title === undefined ? base.title ?? '' : text(body.title, KB_TITLE_MAX);
  if (!title) return { error: 'Le titre est obligatoire.' };
  // Au-delà, le texte ne tiendrait pas dans une description d'encart Discord.
  const content = body.content === undefined ? base.content ?? '' : text(body.content, KB_CONTENT_MAX);
  if (!content) return { error: 'Le contenu est obligatoire.' };

  const position = Number(body.position);
  return {
    data: {
      title,
      category: body.category === undefined ? base.category ?? null : text(body.category, 60) || null,
      content,
      keywords: list(body.keywords, KB_MAX_KEYWORDS, 40) ?? base.keywords ?? [],
      ticketTypeIds: list(body.ticketTypeIds, 25, 100) ?? base.ticketTypeIds ?? [],
      enabled: typeof body.enabled === 'boolean' ? body.enabled : base.enabled ?? true,
      position: Number.isFinite(position) ? Math.max(0, Math.floor(position)) : base.position ?? 0,
    },
  };
}

type Matchable = Pick<TicketKbArticle, 'title' | 'keywords' | 'ticketTypeIds' | 'enabled' | 'position'>;

/** Articles à proposer pour ce texte, du plus pertinent au moins pertinent. */
export function matchKbArticles<T extends Matchable>(articles: T[], text: string, typeId: string | null): T[] {
  const haystack = normalizeKbText(text);
  if (!haystack) return [];
  const words = new Set(haystack.split(/[^\p{L}\p{N}]+/u).filter(Boolean));

  return articles
    .filter((a) => a.enabled && (a.ticketTypeIds.length === 0 || (typeId !== null && a.ticketTypeIds.includes(typeId))))
    .map((article) => {
      const keywordHits = article.keywords.filter((kw) => {
        const needle = normalizeKbText(kw);
        return needle.length > 0 && haystack.includes(needle);
      }).length;
      const titleHits = normalizeKbText(article.title)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length >= MIN_TITLE_WORD && words.has(word)).length;
      return { article, score: keywordHits * KEYWORD_POINTS + titleHits };
    })
    .filter((entry) => entry.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.article.position - b.article.position)
    .slice(0, KB_SUGGESTIONS_MAX)
    .map((entry) => entry.article);
}

export function kbArticleEmbed(article: Pick<TicketKbArticle, 'title' | 'content' | 'category'>, locale: BotLocale): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(article.title.slice(0, 256))
    .setDescription(article.content.slice(0, 4000))
    .setFooter({ text: article.category ? `${m.tkb_footer({}, { locale })} · ${article.category}` : m.tkb_footer({}, { locale }) });
}

/** Articles actifs d'un serveur, pour l'autocomplétion de `/kb` : titre, mot-clé ou catégorie. */
export async function searchKbArticles(guildId: string, query: string, limit = 25) {
  const needle = normalizeKbText(query);
  const rows = await prisma.ticketKbArticle.findMany({
    where: { guildId, enabled: true },
    orderBy: [{ postedCount: 'desc' }, { position: 'asc' }, { title: 'asc' }],
  });
  return rows
    .filter((a) => !needle || [a.title, a.category ?? '', ...a.keywords].some((s) => normalizeKbText(s).includes(needle)))
    .slice(0, limit);
}

// ── Suggestion avant l'ouverture ─────────────────────────────────────────────

export type PendingOpening = { typeId: string; reason: string; description: string; articleIds: string[] };
const PENDING_TTL_SECONDS = 600;
const pendingKey = (guildId: string, userId: string, token: string) => `ticket-kb:${guildId}:${userId}:${token}`;

/**
 * Garde les réponses du formulaire le temps que le membre lise : le `customId`
 * d'un bouton est limité à 100 caractères, le texte du formulaire non.
 */
async function stashPendingOpening(guildId: string, userId: string, pending: PendingOpening): Promise<string> {
  const token = crypto.randomBytes(6).toString('base64url');
  await cache.set(pendingKey(guildId, userId, token), pending, PENDING_TTL_SECONDS);
  return token;
}

/** La clé porte le membre : un bouton transmis à un autre ne retrouve rien. */
export async function takePendingOpening(guildId: string, userId: string, token: string): Promise<PendingOpening | null> {
  const key = pendingKey(guildId, userId, token);
  const pending = await cache.get<PendingOpening>(key);
  if (pending) await cache.delete(key);
  return pending;
}

/**
 * Articles à montrer avant d'ouvrir ce ticket, ou `null` s'il n'y en a pas (réglage
 * éteint, aucun article pertinent) et que l'ouverture doit suivre son cours.
 */
export async function buildOpeningSuggestion(params: {
  guildId: string;
  userId: string;
  enabled: boolean;
  typeId: string;
  reason: string;
  description: string;
  locale: BotLocale;
}) {
  if (!params.enabled) return null;
  const articles = await prisma.ticketKbArticle.findMany({ where: { guildId: params.guildId, enabled: true } });
  const matches = matchKbArticles(articles, `${params.reason}\n${params.description}`, params.typeId);
  if (matches.length === 0) return null;

  const token = await stashPendingOpening(params.guildId, params.userId, {
    typeId: params.typeId, reason: params.reason, description: params.description, articleIds: matches.map((a) => a.id),
  });
  await prisma.ticketKbArticle.updateMany({ where: { id: { in: matches.map((a) => a.id) } }, data: { suggestedCount: { increment: 1 } } });

  return {
    content: m.tkb_suggest_intro({}, { locale: params.locale }),
    embeds: matches.map((a) => kbArticleEmbed(a, params.locale)),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`ticket:kbres:${token}`).setLabel(m.tkb_btn_solved({}, { locale: params.locale })).setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`ticket:kbopen:${token}`).setLabel(m.tkb_btn_open({}, { locale: params.locale })).setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}
