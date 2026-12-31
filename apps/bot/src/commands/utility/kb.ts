import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction, type GuildMember } from 'discord.js';
import type { SlashCommandDefinition } from '../../commands.js';
import prisma from '../../utils/db.js';
import { getCommandMetadata, getEffectiveLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { canManageTicket } from '../../services/features/ticketService.js';
import { ticketHomeGuildId } from '../../services/features/ticketChannelLookup.js';
import { kbArticleEmbed, normalizeKbText, searchKbArticles } from '../../services/features/ticketKbService.js';

/**
 * /kb : poste un article de la base de connaissances dans le salon, dans un
 * ticket ou ailleurs. Réservé au staff des tickets : c'est lui qui répond.
 */

const meta = getCommandMetadata('c7_kb');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addStringOption((o) =>
    o
      .setName('article')
      .setDescription(m.c7_kb_opt_article_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c7_kb_opt_article_desc({}, { locale: 'fr' }) })
      .setRequired(true)
      .setMaxLength(100)
      .setAutocomplete(true),
  );

/** Serveur dont on lit les articles, si ce membre y fait partie du staff ; sinon null. */
async function staffHome(interaction: AutocompleteInteraction | ChatInputCommandInteraction, guildId: string): Promise<string | null> {
  const homeId = await ticketHomeGuildId(guildId, interaction.channelId);
  const config = await prisma.guild.findUnique({ where: { id: homeId } }) as unknown as Record<string, unknown> | null;
  if (!config) return null;
  if (canManageTicket(interaction.member as GuildMember | null, config)) return homeId;
  if (homeId === guildId) return null;
  // Depuis le serveur du staff, ce sont les rôles portés sur le serveur des tickets qui comptent.
  const homeMember = await interaction.client.guilds.cache.get(homeId)?.members.fetch(interaction.user.id).catch(() => null);
  return canManageTicket(homeMember, config) ? homeId : null;
}

async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  // Les titres d'articles ne sont proposés qu'au staff : l'autocomplétion se lit avant toute vérification.
  const homeId = interaction.guildId && await staffHome(interaction, interaction.guildId);
  if (!homeId) {
    await interaction.respond([]);
    return;
  }
  const articles = await searchKbArticles(homeId, interaction.options.getFocused());
  await interaction.respond(articles.map((a) => ({ name: (a.category ? `${a.category} · ${a.title}` : a.title).slice(0, 100), value: `id:${a.id}` })));
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({ content: m.c7_kb_err_guild_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }
  const homeId = await staffHome(interaction, guildId);
  if (!homeId) {
    await interaction.reply({ content: m.c7_ticket_access_err_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const raw = interaction.options.getString('article', true).trim();
  const articles = raw.startsWith('id:')
    ? await prisma.ticketKbArticle.findMany({ where: { id: raw.slice(3), guildId: homeId, enabled: true } })
    : await searchKbArticles(homeId, raw, 100);
  const article = articles.find((a) => normalizeKbText(a.title) === normalizeKbText(raw)) ?? articles[0];
  if (!article) {
    await interaction.reply({ content: m.c7_kb_err_not_found({}, { locale }), flags: [MessageFlags.Ephemeral], allowedMentions: { parse: [] } });
    return;
  }

  await interaction.reply({ embeds: [kbArticleEmbed(article, locale)], allowedMentions: { parse: [] } });
  await prisma.ticketKbArticle.update({ where: { id: article.id }, data: { postedCount: { increment: 1 } } }).catch(() => null);
}

export const kbCommand = { data, execute, autocomplete } satisfies SlashCommandDefinition;
