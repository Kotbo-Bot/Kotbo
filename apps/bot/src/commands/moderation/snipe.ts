/**
 * `/snipe` : derniers messages supprimés ou modifiés d'un salon, lus dans le
 * cache mémoire de 30 minutes (`messageSnipeCache`). Sans mise en cache
 * activée, la commande le dit et propose de l'activer aux administrateurs.
 */
import type { SlashCommandDefinition } from '../../commands.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { cache, getCachedGuild } from '../../utils/cache.js';
import { COLORS_RAW, errorEmbed, separatorOld, text, truncate } from '../../utils/embeds.js';
import { getEffectiveLocale, localized, localizedChoice, type BotLocale } from '../../utils/i18n.js';
import { getChannelSnipes, type SnipeKind } from '../../services/moderation/messageSnipeCache.js';
import * as m from '../../lib/paraglide/messages.js';

export const ENABLE_CACHE_BUTTON_ID = 'modtools:cache:enable';
const MAX_SHOWN = 10;

const data = localized(new SlashCommandBuilder(), 'mt_snipe')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addStringOption((opt) =>
    localized(opt, 'mt_snipe_opt_type').addChoices(
      localizedChoice('mt_snipe_choice_deleted', 'deleted'),
      localizedChoice('mt_snipe_choice_edited', 'edited'),
    ),
  )
  .addChannelOption((opt) =>
    localized(opt, 'mt_snipe_opt_channel').addChannelTypes(
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
      ChannelType.GuildVoice,
      ChannelType.PublicThread,
      ChannelType.PrivateThread,
      ChannelType.AnnouncementThread,
    ),
  );

/** Une ligne citée, sur une seule ligne pour que le message reste lisible. */
function quote(content: string): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  return `> ${flat ? truncate(flat, 300) : '-'}`;
}

function disabledReply(locale: BotLocale, canEnable: boolean) {
  const container = new ContainerBuilder()
    .setAccentColor(COLORS_RAW.warning)
    .addTextDisplayComponents(text(`**${m.mt_snipe_disabled_title({}, { locale })}**\n${m.mt_snipe_disabled_desc({}, { locale })}${canEnable ? '' : `\n${m.mt_snipe_disabled_ask_admin({}, { locale })}`}`));
  if (canEnable) {
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(ENABLE_CACHE_BUTTON_ID).setLabel(m.mt_snipe_enable_button({}, { locale })).setStyle(ButtonStyle.Primary),
    ));
  }
  return { components: [container], flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2] as const };
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);
  const config = await getCachedGuild(interaction.guildId);
  if (!config?.messageCacheEnabled) {
    await interaction.reply(disabledReply(locale, interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)));
    return;
  }

  const channel = interaction.options.getChannel('channel') ?? interaction.channel;
  if (!channel || !channel.permissionsFor(interaction.member).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) {
    await interaction.reply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), m.mt_snipe_no_access({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }

  const kind = (interaction.options.getString('type') ?? 'deleted') as SnipeKind;
  const entries = getChannelSnipes(channel.id, kind).slice(0, MAX_SHOWN);
  const container = new ContainerBuilder().setAccentColor(0x6366f1);
  const title = kind === 'edited'
    ? m.mt_snipe_title_edited({ channel: `<#${channel.id}>` }, { locale })
    : m.mt_snipe_title_deleted({ channel: `<#${channel.id}>` }, { locale });
  container.addTextDisplayComponents(text(`### ${title}`));

  if (entries.length === 0) {
    container.addTextDisplayComponents(text(m.mt_snipe_empty({ channel: `<#${channel.id}>` }, { locale })));
  } else {
    for (const entry of entries) {
      const files = entry.attachmentCount > 0 ? ` · 📎 ${m.mt_snipe_attachments({ count: String(entry.attachmentCount) }, { locale })}` : '';
      const head = `<@${entry.authorId}> (\`${entry.authorTag}\`) · <t:${Math.floor(entry.at / 1000)}:R>${files}`;
      const body = kind === 'edited'
        ? `**${m.mt_snipe_before({}, { locale })}**\n${quote(entry.previousContent ?? '')}\n**${m.mt_snipe_after({}, { locale })}**\n${quote(entry.content)}`
        : quote(entry.content);
      container.addSeparatorComponents(separatorOld(true));
      container.addTextDisplayComponents(text(`${head}\n${body}`));
    }
  }
  container.addTextDisplayComponents(text(`-# ${m.mt_snipe_footer({}, { locale })}`));

  await interaction.reply({
    components: [container],
    flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
    allowedMentions: { parse: [] },
  });
}

/** Bouton « Activer la mise en cache » sous la réponse de `/snipe`. */
export async function handleEnableCacheButton(interaction: ButtonInteraction<'cached'>): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ embeds: [errorEmbed(m.mt_error_title({}, { locale }), m.mt_admin_only({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  await prisma.guild.upsert({
    where: { id: interaction.guildId },
    update: { messageCacheEnabled: true },
    create: { id: interaction.guildId, messageCacheEnabled: true },
  });
  await cache.invalidateGuild(interaction.guildId);
  await interaction.update({
    components: [new ContainerBuilder().setAccentColor(COLORS_RAW.success).addTextDisplayComponents(text(m.mt_snipe_enabled_done({}, { locale })))],
  });
}

export const snipeCommand = { data, execute } satisfies SlashCommandDefinition;
