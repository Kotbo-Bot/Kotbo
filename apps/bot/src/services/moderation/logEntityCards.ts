/**
 * Boutons « Rôle », « Salon », « Emoji » des logs, et la fiche qu'ils ouvrent.
 *
 * Les fiches sont celles de `/role info`, `/channel info` et `/emojis info`.
 * Le bouton garde l'identifiant `logcard:<type>:<id>` : les logs déjà postés restent valides.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type Guild,
} from 'discord.js';

import * as m from '../../lib/paraglide/messages.js';
import { getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import { publicErrorMessage } from '../../utils/publicError.js';

export const LOG_CARD_PREFIX = 'logcard:';

type EntityKind = 'role' | 'channel' | 'emoji';

export interface LogEntityRefs {
  roleId?: string | null;
  channelId?: string | null;
  emojiId?: string | null;
}

/** Rangée de boutons vers les fiches des entités du log, ou `null` s'il n'y en a aucune. */
export function buildLogEntityRow(refs: LogEntityRefs, locale: BotLocale): ActionRowBuilder<ButtonBuilder> | null {
  const buttons: ButtonBuilder[] = [];
  const add = (kind: EntityKind, id: string | null | undefined, label: string) => {
    if (!id || !/^\d{17,20}$/.test(id)) return;
    buttons.push(new ButtonBuilder().setCustomId(`${LOG_CARD_PREFIX}${kind}:${id}`).setLabel(label).setStyle(ButtonStyle.Secondary));
  };
  add('role', refs.roleId, m.y5_advancedLogs_role({}, { locale }));
  add('channel', refs.channelId, m.y5_advancedLogs_channel({}, { locale }));
  add('emoji', refs.emojiId, m.alog_emoji_update_noun({}, { locale }));
  return buttons.length > 0 ? new ActionRowBuilder<ButtonBuilder>().addComponents(buttons) : null;
}

/** Les rangées d'un log, sans les `null`. */
export function logRows<T>(...rows: Array<T | null | undefined>): T[] {
  return rows.filter((row): row is T => !!row);
}

/**
 * Fiche d'une entité, ou `null` si elle n'existe plus (ou si c'est un fil, que
 * `/channel info` ne détaille pas). Réutilise l'affichage des commandes
 * `/role info`, `/channel info` et `/emojis info` : importées à l'appel pour ne
 * pas lier les journaux au chargement des commandes.
 */
export async function renderLogEntityCard(interaction: ButtonInteraction, guild: Guild, kind: EntityKind, id: string): Promise<EmbedBuilder | null> {
  const locale = await getEffectiveLocale(interaction);
  if (kind === 'role') {
    const role = guild.roles.cache.get(id);
    if (!role) return null;
    const { buildRoleInfoEmbed } = await import('./roleInfoCard.js');
    const isMod = !!interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles);
    return buildRoleInfoEmbed(guild, role, interaction.user, locale, isMod);
  }
  if (kind === 'channel') {
    const channel = guild.channels.cache.get(id);
    if (!channel || channel.isThread()) return null;
    const { buildChannelInfoEmbed } = await import('./channelInfoCard.js');
    return buildChannelInfoEmbed(guild, channel, interaction.user, locale);
  }
  const emoji = guild.emojis.cache.get(id);
  if (!emoji) return null;
  const { buildEmojiInfoEmbed } = await import('../../commands/moderation/emojis.js');
  return buildEmojiInfoEmbed(guild, emoji, interaction.user, locale);
}

export async function handleLogEntityButton(interaction: ButtonInteraction): Promise<void> {
  const [, kind, id] = interaction.customId.split(':');
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.guild || (kind !== 'role' && kind !== 'channel' && kind !== 'emoji') || !id) {
    await interaction.reply({ content: m.log_card_unavailable({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  try {
    const card = await renderLogEntityCard(interaction, interaction.guild, kind, id);
    await interaction.editReply(card
      ? { embeds: [card], allowedMentions: { parse: [] } }
      : { content: m.log_card_gone({}, { locale }) });
  } catch (error) {
    await interaction.editReply({ content: publicErrorMessage(error, m.log_card_unavailable({}, { locale })) }).catch(() => null);
  }
}
