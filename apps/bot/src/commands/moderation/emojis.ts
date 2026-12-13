/**
 * `/emojis info` : fiche d'un emoji (Unicode, de ce serveur ou d'un autre).
 * `/emojis roles` : choisir les rôles qui peuvent utiliser un emoji du serveur.
 */
import type { SlashCommandDefinition } from '../../commands.js';
import {
  ActionRowBuilder,
  AuditLogEvent,
  MessageFlags,
  PermissionFlagsBits,
  RoleSelectMenuBuilder,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
  type Guild,
  type GuildEmoji,
  type RoleSelectMenuInteraction,
  type User,
} from 'discord.js';
import { baseEmbed, COLORS, errorEmbed } from '../../utils/embeds.js';
import { getEffectiveLocale, localized, localizedChoice, type BotLocale } from '../../utils/i18n.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { joinWithin } from '../utility/info.js';
import * as m from '../../lib/paraglide/messages.js';

export const EMOJI_ROLES_PREFIX = 'emojirole';

export type ParsedEmoji =
  | { kind: 'custom'; id: string; name: string | null; animated: boolean }
  | { kind: 'unicode'; value: string };

const CUSTOM = /^<(a?):(\w{2,32}):(\d{15,25})>$/;
const SNOWFLAKE = /^\d{15,25}$/;
// Un graphème qui est un pictogramme, un drapeau (indicateurs régionaux) ou une touche (U+20E3) ; les chiffres et lettres seuls sont refusés.
const UNICODE_EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function parseEmojiInput(raw: string): ParsedEmoji | null {
  const input = raw.trim();
  const custom = CUSTOM.exec(input);
  if (custom) return { kind: 'custom', id: custom[3]!, name: custom[2]!, animated: custom[1] === 'a' };
  if (SNOWFLAKE.test(input)) return { kind: 'custom', id: input, name: null, animated: false };
  const graphemes = [...segmenter.segment(input)];
  if (graphemes.length === 1 && UNICODE_EMOJI.test(input)) return { kind: 'unicode', value: input };
  return null;
}

/** Emplacements par type (statique, animé) selon le palier de boost. */
function emojiSlotLimit(guild: Guild): number {
  return [50, 100, 150, 250][guild.premiumTier] ?? 50;
}

async function emojiAuthorMention(guild: Guild, emojiId: string): Promise<string | null> {
  try {
    const user = await guild.emojis.fetchAuthor(emojiId);
    return `${user}`;
  } catch { /* droit manquant : on tente le journal d'audit */ }
  try {
    const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.EmojiCreate, limit: 100 });
    const entry = logs.entries.find((e) => e.targetId === emojiId);
    return entry?.executor ? `${entry.executor}` : null;
  } catch {
    return null;
  }
}

const data = localized(new SlashCommandBuilder(), 'fi_emojis')
  .setContexts(0)
  .addSubcommand((sub) =>
    localized(sub, 'fi_emojis_info')
      .addStringOption((o) => localized(o, 'fi_emojis_info_opt').setRequired(true)),
  )
  .addSubcommand((sub) =>
    localized(sub, 'fi_emojis_roles')
      .addStringOption((o) => localized(o, 'fi_emojis_roles_opt').setRequired(true))
      .addStringOption((o) =>
        localized(o, 'fi_emojis_roles_mode_opt').addChoices(
          localizedChoice('fi_emojis_choice_allow', 'allow'),
          localizedChoice('fi_emojis_choice_except', 'except'),
        ),
      ),
  );

async function reply(interaction: ChatInputCommandInteraction, locale: BotLocale, text: string): Promise<void> {
  await interaction.reply({ embeds: [errorEmbed(m.fi_error_title({}, { locale }), text)], flags: [MessageFlags.Ephemeral] });
}

async function executeInfo(interaction: ChatInputCommandInteraction<'cached'>, locale: BotLocale): Promise<void> {
  const parsed = parseEmojiInput(interaction.options.getString('emoji', true));
  if (!parsed) return reply(interaction, locale, m.fi_emojis_invalid({}, { locale }));
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const guild = interaction.guild;
  const embed = baseEmbed(COLORS.info, { user: interaction.user });

  if (parsed.kind === 'unicode') {
    const codes = [...parsed.value].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' ');
    embed.setTitle(parsed.value).setDescription(m.fi_emojis_unicode({ codes }, { locale }));
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  const own = guild.emojis.cache.get(parsed.id);
  const other = own ? null : interaction.client.emojis.cache.get(parsed.id);
  const animated = (own ?? other)?.animated ?? parsed.animated;
  const kind = animated ? m.fi_emojis_animated({}, { locale }) : m.fi_emojis_static({}, { locale });

  if (!own) {
    embed
      .setTitle(parsed.name ? `:${parsed.name}:` : parsed.id)
      .setDescription(other
        ? m.fi_emojis_foreign({ guild: other.guild.name }, { locale })
        : m.fi_emojis_unknown({ id: parsed.id, kind }, { locale }));
    if (other) embed.setThumbnail(other.imageURL());
    await interaction.editReply({ embeds: [embed] });
    return;
  }

  await interaction.editReply({ embeds: [await buildEmojiInfoEmbed(guild, own, interaction.user, locale)], allowedMentions: { parse: [] } });
}

/** Fiche d'un emoji du serveur, partagée par `/emojis info` et le bouton « Emoji » des journaux. */
export async function buildEmojiInfoEmbed(guild: Guild, own: GuildEmoji, user: User, locale: BotLocale): Promise<EmbedBuilder> {
  const embed = baseEmbed(COLORS.info, { user });
  const kind = own.animated ? m.fi_emojis_animated({}, { locale }) : m.fi_emojis_static({}, { locale });
  const author = await emojiAuthorMention(guild, own.id);
  const roles = [...own.roles.cache.values()].map((r) => r.toString());
  const limit = emojiSlotLimit(guild);
  const used = (isAnimated: boolean) => guild.emojis.cache.filter((e) => e.animated === isAnimated).size;
  return embed
    .setTitle(`:${own.name}:`)
    .setThumbnail(own.imageURL())
    .setDescription(m.fi_emojis_custom_summary({ id: own.id, kind, date: `<t:${Math.floor(own.createdTimestamp / 1000)}:D>` }, { locale }))
    .addFields(
      { name: m.fi_emojis_author_title({}, { locale }), value: author ?? m.fi_emojis_author_unknown({}, { locale }) },
      {
        name: m.fi_emojis_roles_title({}, { locale }),
        value: roles.length ? joinWithin(roles, ', ', 1024, (n) => m.c6_info_and_more({ count: n }, { locale })) : m.fi_emojis_roles_none({}, { locale }),
      },
      {
        name: m.fi_emojis_slots_title({}, { locale }),
        value: m.fi_emojis_slots_value({
          free: Math.max(0, limit - used(false)), max: limit,
          freeAnimated: Math.max(0, limit - used(true)), maxAnimated: limit,
        }, { locale }),
      },
    );
}

async function executeRoles(interaction: ChatInputCommandInteraction<'cached'>, locale: BotLocale): Promise<void> {
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuildExpressions)) {
    return reply(interaction, locale, m.fi_emojis_need_perm({}, { locale }));
  }
  const parsed = parseEmojiInput(interaction.options.getString('emoji', true));
  const emoji = parsed?.kind === 'custom' ? interaction.guild.emojis.cache.get(parsed.id) : undefined;
  if (!emoji) return reply(interaction, locale, parsed ? m.fi_emojis_not_in_guild({}, { locale }) : m.fi_emojis_invalid({}, { locale }));

  const mode = interaction.options.getString('mode') === 'except' ? 'except' : 'allow';
  const select = new RoleSelectMenuBuilder()
    .setCustomId(`${EMOJI_ROLES_PREFIX}:${emoji.id}:${mode}`)
    .setPlaceholder(m.fi_emojis_placeholder({}, { locale }))
    .setMinValues(0)
    .setMaxValues(25);
  if (mode === 'allow' && emoji.roles.cache.size) select.setDefaultRoles([...emoji.roles.cache.keys()].slice(0, 25));
  const prompt = mode === 'allow' ? m.fi_emojis_prompt_allow : m.fi_emojis_prompt_except;
  await interaction.reply({
    content: prompt({ emoji: `${emoji}` }, { locale }),
    components: [new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(select)],
    flags: [MessageFlags.Ephemeral],
  });
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ embeds: [errorEmbed(m.fi_error_title({}, { locale }), m.fi_guild_only({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }
  if (interaction.options.getSubcommand() === 'roles') return executeRoles(interaction, locale);
  return executeInfo(interaction, locale);
}

/** Choix des rôles : `emojirole:<emojiId>:<allow|except>`. */
export async function handleEmojiRolesSelect(interaction: RoleSelectMenuInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  const [, emojiId, mode] = interaction.customId.split(':');
  const fail = (text: string) => interaction.update({ content: text, components: [] });
  if (!interaction.inCachedGuild() || !emojiId) return;
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuildExpressions)) {
    await fail(m.fi_emojis_need_perm({}, { locale }));
    return;
  }
  const guild = interaction.guild;
  const emoji = guild.emojis.cache.get(emojiId);
  if (!emoji) {
    await fail(m.fi_emojis_gone({}, { locale }));
    return;
  }

  const picked = interaction.roles.filter((r) => r.id !== guild.id);
  // Hiérarchie : on ne choisit que des rôles strictement sous son rôle le plus haut (le propriétaire est exempté).
  if (interaction.user.id !== guild.ownerId) {
    const top = interaction.member.roles.highest;
    const blocked = picked.filter((r) => r.position >= top.position);
    if (blocked.size) {
      await fail(m.fi_emojis_hierarchy({ roles: blocked.map((r) => r.toString()).join(', ') }, { locale }));
      return;
    }
  }

  // Sans sélection, aucune restriction (même en mode « sauf »).
  const allowed = mode === 'except' && picked.size
    ? guild.roles.cache.filter((r) => r.id !== guild.id && !picked.has(r.id))
    : picked;
  try {
    await emoji.edit({ roles: [...allowed.keys()], reason: `/emojis roles par ${interaction.user.tag}` });
  } catch (err) {
    await fail(publicErrorMessage(err, m.fi_emojis_failed({}, { locale })));
    return;
  }
  await interaction.update({
    content: allowed.size
      ? m.fi_emojis_done({ emoji: `${emoji}`, roles: joinWithin([...allowed.values()].map((r) => r.toString()), ', ', 1500, (n) => m.c6_info_and_more({ count: n }, { locale })) }, { locale })
      : m.fi_emojis_done_all({ emoji: `${emoji}` }, { locale }),
    components: [],
    allowedMentions: { parse: [] },
  });
}

export const emojisCommand = { data, execute } satisfies SlashCommandDefinition;
