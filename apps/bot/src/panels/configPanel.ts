import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  ModalBuilder,
  LabelBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Client,
  type TextChannel,
  RoleSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  BaseInteraction,
} from 'discord.js';
import prisma from '../utils/db.js';
import { COLORS, categoryEmoji, feedStatusEmoji, truncate } from '../utils/embeds.js';
import { acknowledgeInteraction, renderPanelTarget } from '../utils/interactionResponses.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../utils/i18n.js';
import * as m from '../lib/paraglide/messages.js';

function panelLocale(target: TextChannel | BaseInteraction, guildId: string): Promise<BotLocale> {
  return target instanceof BaseInteraction ? getEffectiveLocale(target) : resolveGuildLocale(guildId);
}

export async function sendConfigPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const guild = await prisma.guild.findUnique({
    where: { id: guildId },
    include: { feeds: { orderBy: { category: 'asc' } } },
  });
  
  if (!guild) return;

  const feedCount = guild.feeds.length;
  const activeFeeds = guild.feeds.filter((f) => f.enabled).length;

  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_main_title({}, { locale }))
    .setDescription(
      m.x2_cfgp_main_desc({}, { locale }),
    )
    .addFields(
      { name: m.x2_cfgp_f_rss({}, { locale }), value: m.x2_cfgp_f_rss_value({ active: activeFeeds, total: feedCount }, { locale }), inline: true },
      { name: m.x2_cfgp_f_youtube({}, { locale }), value: guild.youtubeEnabled ? m.x2_cfgp_on({}, { locale }) : m.x2_cfgp_off({}, { locale }), inline: true },
      { name: m.x2_cfgp_f_digest({}, { locale }), value: guild.digestEnabled ? m.x2_cfgp_digest_value({ time: guild.digestTime, frequency: guild.digestFrequency === 'WEEKLY' ? m.x2_cfgp_freq_weekly_short({}, { locale }) : m.x2_cfgp_freq_daily({}, { locale }) }, { locale }) : m.x2_cfgp_off({}, { locale }), inline: true },
      { name: m.x2_cfgp_f_translation({}, { locale }), value: guild.translationEnabled ? `🟢 → ${guild.defaultTranslateTo}` : m.x2_cfgp_off_fem({}, { locale }), inline: true },
      { name: m.x2_cfgp_f_public_channel({}, { locale }), value: guild.publicChannelId ? `<#${guild.publicChannelId}>` : m.x2_cfgp_not_set({}, { locale }), inline: true },
      { name: m.x2_cfgp_f_digest_channel({}, { locale }), value: guild.digestChannelId ? `<#${guild.digestChannelId}>` : `<#${guild.publicChannelId ?? '?'}>`, inline: true },
      { name: m.x2_cfgp_f_yt_channel({}, { locale }), value: guild.youtubeChannelId ? `<#${guild.youtubeChannelId}>` : (guild.nathanChannelId ? `<#${guild.nathanChannelId}>` : m.x2_cfgp_default_cross({}, { locale })), inline: true },
      { name: m.x2_cfgp_f_moderators({}, { locale }), value: guild.moderatorRoleId ? `<@&${guild.moderatorRoleId}>` : m.x2_cfgp_admin_only({}, { locale }), inline: true },
    )
    .setTimestamp()
    .setFooter({ text: m.x2_cfgp_main_footer({}, { locale }) });

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:feeds').setLabel(m.x2_cfgp_btn_manage_feeds({}, { locale })).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('config:youtube_panel').setLabel(m.x2_cfgp_f_youtube({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:digest').setLabel(m.x2_cfgp_f_digest({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:translation').setLabel(m.x2_cfgp_f_translation({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:channels').setLabel(m.x2_cfgp_btn_channels({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:keywords').setLabel(m.x2_cfgp_btn_global_keywords({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:set_mod_role').setLabel(m.x2_cfgp_btn_mod_role({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:set_yt_channel').setLabel(m.x2_cfgp_btn_yt_short({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:refresh').setLabel(m.x2_cfgp_btn_refresh({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  await renderPanelTarget(target, { embeds: [embed], components: [row1, row2] });
}

export async function sendFeedsPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const feeds = await prisma.feed.findMany({ where: { guildId }, orderBy: { category: 'asc' } });

  if (feeds.length === 0) {
    const embed = new EmbedBuilder()
      .setColor(COLORS.warning)
      .setTitle(m.x2_cfgp_f_rss({}, { locale }))
      .setDescription(m.x2_cfgp_feeds_empty({}, { locale }));
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('config:feed:add').setLabel(m.x2_cfgp_btn_add_feed({}, { locale })).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_cfgp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
    );
    await renderPanelTarget(target, { embeds: [embed], components: [row] });
    return;
  }

  const byCategory = new Map<string, typeof feeds>();
  for (const f of feeds) {
    if (!byCategory.has(f.category)) byCategory.set(f.category, []);
    byCategory.get(f.category)!.push(f);
  }

  const allAutoPublish = feeds.every((f) => f.autoPublish);
  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_feeds_title({ count: feeds.length }, { locale }))
    .setDescription(
      m.x2_cfgp_feeds_desc({ status: allAutoPublish ? m.x2_cfgp_autopub_all({}, { locale }) : m.x2_cfgp_autopub_partial({}, { locale }) }, { locale }),
    );

  for (const [cat, catFeeds] of byCategory) {
    embed.addFields({
      name: `${categoryEmoji(cat)} ${cat}`,
      value: catFeeds.map((f) => `${feedStatusEmoji(f.enabled)} **${f.name}**${f.autoPublish ? ' ⚡' : ''}`).join('\n'),
    });
  }

  const selectOptions = feeds.slice(0, 25).map((f) => ({
    label: truncate(f.name, 100),
    value: f.id,
    description: `${f.category} · ${f.enabled ? m.x2_cfgp_enabled_plain({}, { locale }) : m.x2_cfgp_disabled_plain({}, { locale })}`,
    emoji: feedStatusEmoji(f.enabled),
  }));

  const select = new StringSelectMenuBuilder()
    .setCustomId('config:feed:select')
    .setPlaceholder(m.x2_cfgp_feed_select_placeholder({}, { locale }))
    .addOptions(selectOptions);

  const row1 = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('config:feed:autopub_all')
      .setLabel(allAutoPublish ? m.x2_cfgp_btn_autopub_off({}, { locale }) : m.x2_cfgp_btn_autopub_on({}, { locale }))
      .setStyle(allAutoPublish ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId('config:feed:add').setLabel(m.x2_cfgp_btn_add({}, { locale })).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_cfgp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  await renderPanelTarget(target, { embeds: [embed], components: [row1, row2] });
}

export async function sendRoleSelectionPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_modrole_title({}, { locale }))
    .setDescription(m.x2_cfgp_modrole_desc({}, { locale }));

  const select = new RoleSelectMenuBuilder()
    .setCustomId('config:select_mod_role')
    .setPlaceholder(m.x2_cfgp_pick_role({}, { locale }))
    .setMinValues(1)
    .setMaxValues(1);

  const row1 = new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(select);
  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_cfgp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:reset_mod_role').setLabel(m.x2_cfgp_btn_reset({}, { locale })).setStyle(ButtonStyle.Danger),
  );

  await renderPanelTarget(target, { embeds: [embed], components: [row1, row2] });
}

export async function sendChannelSelectionPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_ytchan_title({}, { locale }))
    .setDescription(m.x2_cfgp_ytchan_desc({}, { locale }));

  const select = new ChannelSelectMenuBuilder()
    .setCustomId('config:select_yt_channel')
    .setPlaceholder(m.x2_cfgp_pick_channel({}, { locale }))
    .addChannelTypes(ChannelType.GuildText);

  const row1 = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(select);
  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_cfgp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:reset_yt_channel').setLabel(m.x2_cfgp_btn_reset({}, { locale })).setStyle(ButtonStyle.Danger),
  );

  await renderPanelTarget(target, { embeds: [embed], components: [row1, row2] });
}

export async function sendYouTubeConfigPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) return;

  const shortRoleId = guild.youtubeShortRoleId;
  const videoRoleId = guild.youtubeVideoRoleId;

  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_yt_title({}, { locale }))
    .setDescription(m.x2_cfgp_yt_desc({}, { locale }))
    .addFields(
      { name: m.x2_cfgp_status({}, { locale }), value: guild.youtubeEnabled ? m.x2_cfgp_on({}, { locale }) : m.x2_cfgp_off({}, { locale }), inline: true },
      { name: m.x2_cfgp_channel({}, { locale }), value: guild.youtubeChannelId ? `<#${guild.youtubeChannelId}>` : (guild.nathanChannelId ? `<#${guild.nathanChannelId}>` : m.x2_cfgp_default_cross({}, { locale })), inline: true },
      { name: '\u200B', value: '\u200B', inline: true },
      { name: m.x2_cfgp_yt_mention_shorts({}, { locale }), value: shortRoleId ? `<@&${shortRoleId}>` : m.x2_cfgp_none_cross({}, { locale }), inline: true },
      { name: m.x2_cfgp_yt_mention_videos({}, { locale }), value: videoRoleId ? `<@&${videoRoleId}>` : m.x2_cfgp_none_cross({}, { locale }), inline: true },
    );

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:youtube_toggle').setLabel(guild.youtubeEnabled ? m.x2_cfgp_btn_disable({}, { locale }) : m.x2_cfgp_btn_enable({}, { locale })).setStyle(guild.youtubeEnabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId('config:set_yt_channel').setLabel(m.x2_cfgp_f_yt_channel({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:yt_role_short').setLabel(m.x2_cfgp_btn_role_shorts({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:yt_role_video').setLabel(m.x2_cfgp_btn_role_videos({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_cfgp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  await renderPanelTarget(target, { embeds: [embed], components: [row1, row2] });
}

export async function sendYouTubeRoleSelectionPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
  type: 'short' | 'video'
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(type === 'short' ? m.x2_cfgp_ytrole_title_short({}, { locale }) : m.x2_cfgp_ytrole_title_video({}, { locale }))
    .setDescription(m.x2_cfgp_ytrole_desc({ kind: type === 'short' ? m.x2_cfgp_kind_short({}, { locale }) : m.x2_cfgp_kind_video({}, { locale }) }, { locale }));

  const select = new RoleSelectMenuBuilder()
    .setCustomId(`config:select_yt_${type}_role`)
      .setPlaceholder(m.x2_cfgp_pick_role({}, { locale }))
    .setMinValues(1)
    .setMaxValues(1);

  const row1 = new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(select);
  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:youtube_panel').setLabel(m.x2_cfgp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`config:reset_yt_${type}_role`).setLabel(m.x2_cfgp_btn_reset({}, { locale })).setStyle(ButtonStyle.Danger),
  );

  await renderPanelTarget(target, { embeds: [embed], components: [row1, row2] });
}


export function buildAddFeedModal(locale: BotLocale): ModalBuilder {
  return new ModalBuilder()
    .setCustomId('modal:feed:add')
    .setTitle(m.x2_cfgp_addfeed_title({}, { locale }))
    .addLabelComponents(
      new LabelBuilder().setLabel(m.x2_cfgp_addfeed_name({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId('feed_name').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100)),
      new LabelBuilder().setLabel(m.x2_cfgp_addfeed_url({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId('feed_url').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(500)),
      new LabelBuilder().setLabel(m.x2_cfgp_addfeed_category({}, { locale })).setDescription(m.x2_cfgp_addfeed_category_desc({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId('feed_category').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(50).setPlaceholder(m.x2_cfgp_addfeed_category_ph({}, { locale }))),
      new LabelBuilder().setLabel(m.x2_cfgp_addfeed_lang({}, { locale })).setDescription(m.x2_cfgp_addfeed_lang_desc({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId('feed_lang').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(10).setPlaceholder(m.x2_cfgp_addfeed_lang_ph({}, { locale }))),
      new LabelBuilder().setLabel(m.x2_cfgp_addfeed_autopub({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId('feed_autopublish').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(3).setPlaceholder(m.x2_cfgp_addfeed_autopub_ph({}, { locale }))),
    );
}

export async function sendDigestPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) return;

  const freq = guild.digestFrequency;
  const roleId = guild.digestRoleId;
  const customText = guild.digestCustomText;

  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_digest_title({}, { locale }))
    .setDescription(m.x2_cfgp_digest_desc({}, { locale }))
    .addFields(
      { name: m.x2_cfgp_status({}, { locale }), value: guild.digestEnabled ? m.x2_cfgp_on({}, { locale }) : m.x2_cfgp_off({}, { locale }), inline: true },
      { name: m.x2_cfgp_digest_frequency({}, { locale }), value: freq === 'WEEKLY' ? m.x2_cfgp_digest_weekly_sunday({}, { locale }) : m.x2_cfgp_digest_daily_long({}, { locale }), inline: true },
      { name: m.x2_cfgp_digest_time({}, { locale }), value: guild.digestTime, inline: true },
      { name: m.x2_cfgp_digest_role({}, { locale }), value: roleId ? `<@&${roleId}>` : m.x2_cfgp_none_cross({}, { locale }), inline: true },
      { name: m.x2_cfgp_digest_intro({}, { locale }), value: customText ? m.x2_cfgp_defined({}, { locale }) : m.x2_cfgp_not_set({}, { locale }), inline: true },
    );

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:digest:toggle').setLabel(guild.digestEnabled ? m.x2_cfgp_btn_disable({}, { locale }) : m.x2_cfgp_btn_enable({}, { locale })).setStyle(guild.digestEnabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId('config:digest:freq').setLabel(freq === 'DAILY' ? m.x2_cfgp_digest_btn_weekly({}, { locale }) : m.x2_cfgp_digest_btn_daily({}, { locale })).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('config:digest:text').setLabel(m.x2_cfgp_digest_btn_text({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:digest:role').setLabel(m.x2_cfgp_digest_btn_role({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_cfgp_btn_back_menu({}, { locale })).setStyle(ButtonStyle.Secondary),
  );

  await renderPanelTarget(target, { embeds: [embed], components: [row1, row2] });
}

export async function sendDigestRoleSelectionPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_digestrole_title({}, { locale }))
    .setDescription(m.x2_cfgp_digestrole_desc({}, { locale }));

  const select = new RoleSelectMenuBuilder()
    .setCustomId('config:digest:select_role')
    .setPlaceholder(m.x2_cfgp_pick_role({}, { locale }))
    .setMinValues(1)
    .setMaxValues(1);

  const row1 = new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(select);
  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:digest:panel').setLabel(m.x2_cfgp_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:digest:reset_role').setLabel(m.x2_cfgp_btn_reset({}, { locale })).setStyle(ButtonStyle.Danger),
  );

  await renderPanelTarget(target, { embeds: [embed], components: [row1, row2] });
}

export function buildDigestModal(locale: BotLocale, guild?: { digestTime?: string | null, digestCustomText?: string | null } | null): ModalBuilder {
  return new ModalBuilder()
    .setCustomId('modal:digest:config')
    .setTitle(m.x2_cfgp_digestmodal_title({}, { locale }))
    .addLabelComponents(
      new LabelBuilder().setLabel(m.x2_cfgp_digestmodal_time({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId("digest_time").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(5).setValue(guild?.digestTime ?? "08:00")),
      new LabelBuilder().setLabel(m.x2_cfgp_digestmodal_text({}, { locale })).setTextInputComponent(new TextInputBuilder().setCustomId("digest_text").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500).setValue(guild?.digestCustomText ?? "")),
    );
}

export async function sendGlobalKeywordsPanel(
  client: Client,
  guildId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const guild = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guild) return;

  const formatKws = (kws: string[]) => {
    if (kws.length === 0) return m.x2_cfgp_kw_none({}, { locale });
    let str = kws.map((w) => `\`${w}\``).join(', ');
    if (str.length > 1000) {
      str = str.slice(0, 997) + '...';
    }
    return str;
  };

  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_kw_global_title({}, { locale }))
    .setDescription(m.x2_cfgp_kw_global_desc({}, { locale }))
    .addFields(
      { name: m.x2_cfgp_kw_always_include({ count: guild.globalIncludeKeywords.length }, { locale }), value: formatKws(guild.globalIncludeKeywords), inline: false },
      { name: m.x2_cfgp_kw_always_exclude({ count: guild.globalExcludeKeywords.length }, { locale }), value: formatKws(guild.globalExcludeKeywords), inline: false },
      { name: m.x2_cfgp_kw_ignored({ count: guild.globalIgnoredKeywords.length }, { locale }), value: formatKws(guild.globalIgnoredKeywords), inline: false },
    );

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:kw:global:include').setLabel(m.x2_cfgp_kw_btn_include({}, { locale })).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('config:kw:global:exclude').setLabel(m.x2_cfgp_kw_btn_exclude({}, { locale })).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('config:kw:global:ignore').setLabel(m.x2_cfgp_kw_btn_ignore({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('config:kw:global:clear_confirm').setLabel(m.x2_cfgp_kw_btn_clear({}, { locale })).setStyle(ButtonStyle.Danger),
  );

  const allKeywords = [
    ...guild.globalIncludeKeywords.map(k => ({ label: `${m.x2_cfgp_kw_tag_include({}, { locale })} ${truncate(k, 50)}`, value: `global:include:${k}` })),
    ...guild.globalExcludeKeywords.map(k => ({ label: `${m.x2_cfgp_kw_tag_exclude({}, { locale })} ${truncate(k, 50)}`, value: `global:exclude:${k}` })),
    ...guild.globalIgnoredKeywords.map(k => ({ label: `${m.x2_cfgp_kw_tag_ignore({}, { locale })} ${truncate(k, 50)}`, value: `global:ignore:${k}` })),
  ].slice(0, 25);

  const components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [row1];

  if (allKeywords.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('config:kw:remove')
      .setPlaceholder(m.x2_cfgp_kw_remove_placeholder({}, { locale }))
      .addOptions(allKeywords);
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
  }

  const rowBack = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('cfg:back:main').setLabel(m.x2_cfgp_btn_back_menu({}, { locale })).setStyle(ButtonStyle.Secondary),
  );
  components.push(rowBack);

  await renderPanelTarget(target, { embeds: [embed], components });
}

export async function sendFeedKeywordsPanel(
  client: Client,
  guildId: string,
  feedId: string,
  target: TextChannel | BaseInteraction,
): Promise<void> {
  if (target instanceof BaseInteraction) {
    await acknowledgeInteraction(target);
  }
  const locale = await panelLocale(target, guildId);
  const feed = await prisma.feed.findUnique({ where: { id: feedId } });
  if (!feed) return;

  const formatKws = (kws: string[]) => {
    if (kws.length === 0) return m.x2_cfgp_kw_none({}, { locale });
    let str = kws.map((w) => `\`${w}\``).join(', ');
    if (str.length > 1000) {
      str = str.slice(0, 997) + '...';
    }
    return str;
  };

  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(m.x2_cfgp_kw_feed_title({}, { locale }))
    .setDescription(m.x2_cfgp_kw_feed_desc({ name: feed.name }, { locale }))
    .addFields(
      { name: m.x2_cfgp_kw_include_count({ count: feed.includeKeywords.length }, { locale }), value: formatKws(feed.includeKeywords), inline: false },
      { name: m.x2_cfgp_kw_exclude_count({ count: feed.excludeKeywords.length }, { locale }), value: formatKws(feed.excludeKeywords), inline: false },
      { name: m.x2_cfgp_kw_ignored({ count: feed.ignoredKeywords.length }, { locale }), value: formatKws(feed.ignoredKeywords), inline: false },
    );

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`config:kw:feed:include:${feed.id}`).setLabel(m.x2_cfgp_kw_btn_include({}, { locale })).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`config:kw:feed:exclude:${feed.id}`).setLabel(m.x2_cfgp_kw_btn_exclude({}, { locale })).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`config:kw:feed:ignore:${feed.id}`).setLabel(m.x2_cfgp_kw_btn_ignore({}, { locale })).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`config:kw:feed:clear_confirm:${feed.id}`).setLabel(m.x2_cfgp_kw_btn_clear({}, { locale })).setStyle(ButtonStyle.Danger),
  );

  const allKeywords = [
    ...feed.includeKeywords.map(k => ({ label: `${m.x2_cfgp_kw_tag_include({}, { locale })} ${truncate(k, 50)}`, value: `feed:${feed.id}:include:${k}` })),
    ...feed.excludeKeywords.map(k => ({ label: `${m.x2_cfgp_kw_tag_exclude({}, { locale })} ${truncate(k, 50)}`, value: `feed:${feed.id}:exclude:${k}` })),
    ...feed.ignoredKeywords.map(k => ({ label: `${m.x2_cfgp_kw_tag_ignore({}, { locale })} ${truncate(k, 50)}`, value: `feed:${feed.id}:ignore:${k}` })),
  ].slice(0, 25);

  const components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [row1];

  if (allKeywords.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('config:kw:remove')
      .setPlaceholder(m.x2_cfgp_kw_remove_placeholder({}, { locale }))
      .addOptions(allKeywords);
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
  }

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('config:feeds').setLabel(m.x2_cfgp_btn_back_feeds({}, { locale })).setStyle(ButtonStyle.Secondary),
  );
  components.push(row2);

  await renderPanelTarget(target, { embeds: [embed], components });
}

export function buildKeywordModal(
  customId: string,
  title: string,
  locale: BotLocale,
): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(truncate(title, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel(m.x2_cfgp_kwmodal_label({}, { locale })).setTextInputComponent(new TextInputBuilder()
        .setCustomId('keywords_input')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setPlaceholder(m.x2_cfgp_kwmodal_placeholder({}, { locale }))),
    );
}
