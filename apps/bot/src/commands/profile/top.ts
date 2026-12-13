import type { SlashCommandDefinition } from '../../commands.js';
import { SlashCommandBuilder, type ChatInputCommandInteraction, EmbedBuilder, MessageFlags } from 'discord.js';
import {
  getRichestPlayers,
  getTopByLevel,
  getTopByMonstersKilled,
  getTopByFishCaught,
  getTopByItems,
  getOrCreateEconomyConfig,
} from '../../services/features/economyService.js';
import { errorEmbed, COLORS } from '../../utils/embeds.js';
import prisma from '../../utils/db.js';
import { getCommandMetadata, getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { publicErrorMessage } from '../../utils/publicError.js';

const meta = getCommandMetadata('c5_top');

const choice = (key: 'argent' | 'rpg' | 'items' | 'monstres' | 'peche') => ({
  name: m[`c5_top_choice_${key}`]({}, { locale: 'en' }),
  name_localizations: { fr: m[`c5_top_choice_${key}`]({}, { locale: 'fr' }) },
  value: key,
});

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addStringOption(option =>
    option
      .setName('type')
      .setDescription(m.c5_top_opt_type({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c5_top_opt_type({}, { locale: 'fr' }) })
      .setRequired(true)
      .addChoices(
        choice('argent'),
        choice('rpg'),
        choice('items'),
        choice('monstres'),
        choice('peche'),
      ),
  );

/**
 * Meilleur étage de la Tour de chaque joueur, quand la Tour est active sur le serveur : il
 * s'ajoute aux lignes des classements RPG. `null` : Tour éteinte, rien à afficher.
 */
async function towerFloors(guildId: string, userIds: string[]): Promise<Map<string, number> | null> {
  const tower = await prisma.rpgTowerConfig.findUnique({ where: { guildId }, select: { enabled: true } });
  if (!tower?.enabled || userIds.length === 0) return null;
  const profiles = await prisma.rpgTowerProfile.findMany({
    where: { guildId, userId: { in: userIds } },
    select: { userId: true, bestFloorAllTime: true },
  });
  return new Map(profiles.map((profile) => [profile.userId, profile.bestFloorAllTime]));
}

function towerSuffix(floors: Map<string, number> | null, userId: string, locale: BotLocale): string {
  return floors ? m.x1_top_tower_suffix({floor: floors.get(userId) ?? 0}, { locale }) : '';
}

function medal(index: number): string {
  if (index === 0) return '🥇';
  if (index === 1) return '🥈';
  if (index === 2) return '🥉';
  return `\`#${index + 1}\``;
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId;
  const locale = await getEffectiveLocale(interaction);
  if (!guildId) {
    await interaction.reply({ content: m.x1_top_guild_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  await interaction.deferReply();

  const type = interaction.options.getString('type', true);
  const config = await getOrCreateEconomyConfig(guildId);

  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTimestamp()
    .setFooter({ text: `${interaction.guild?.name ?? m.x1_top_server({}, { locale })}` });

  try {
    if (type === 'argent') {
      const players = await getRichestPlayers(guildId, 10);
      if (players.length === 0) {
        await interaction.editReply({ embeds: [errorEmbed(m.x1_top_empty_title({}, { locale }), m.x1_top_empty_coins({}, { locale }))] });
        return;
      }
      embed.setTitle(m.x1_top_title_coins({guild: interaction.guild?.name ?? ''}, { locale }));
      embed.setDescription(
        players.map((p, i) =>
          m.x1_top_line_coins({medal: medal(i), id: p.userId, balance: p.balance.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-GB'), emoji: config.currencyEmoji, level: p.level}, { locale })
        ).join('\n')
      );

    } else if (type === 'rpg') {
      const players = await getTopByLevel(guildId, 10);
      if (players.length === 0) {
        await interaction.editReply({ embeds: [errorEmbed(m.x1_top_empty_title({}, { locale }), m.x1_top_empty_rpg({}, { locale }))] });
        return;
      }
      embed.setTitle(m.x1_top_title_rpg({guild: interaction.guild?.name ?? ''}, { locale }));
      const floors = await towerFloors(guildId, players.map((p) => p.userId));
      embed.setDescription(
        players.map((p, i) => {
          const xpNeeded = p.level * 100;
          return m.x1_top_line_rpg({medal: medal(i), id: p.userId, level: p.level, xp: p.xp, needed: xpNeeded, attack: p.attack, defense: p.defense, tower: towerSuffix(floors, p.userId, locale)}, { locale });
        }).join('\n')
      );

    } else if (type === 'items') {
      const players = await getTopByItems(guildId, 10);
      if (players.length === 0) {
        await interaction.editReply({ embeds: [errorEmbed(m.x1_top_empty_title({}, { locale }), m.x1_top_empty_items({}, { locale }))] });
        return;
      }
      embed.setTitle(m.x1_top_title_items({guild: interaction.guild?.name ?? ''}, { locale }));
      embed.setDescription(
        players.map((p, i) =>
          m.x1_top_line_items({medal: medal(i), id: p.userId, count: p.totalItems, level: p.level}, { locale })
        ).join('\n')
      );

    } else if (type === 'monstres') {
      const players = await getTopByMonstersKilled(guildId, 10);
      if (players.length === 0) {
        await interaction.editReply({ embeds: [errorEmbed(m.x1_top_empty_title({}, { locale }), m.x1_top_empty_monsters({}, { locale }))] });
        return;
      }
      embed.setTitle(m.x1_top_title_monsters({guild: interaction.guild?.name ?? ''}, { locale }));
      const floors = await towerFloors(guildId, players.map((p) => p.userId));
      embed.setDescription(
        players.map((p, i) =>
          m.x1_top_line_monsters({medal: medal(i), id: p.userId, kills: p.totalMonstersKilled, bosses: p.totalBossesKilled, level: p.level, tower: towerSuffix(floors, p.userId, locale)}, { locale })
        ).join('\n')
      );

    } else if (type === 'peche') {
      const players = await getTopByFishCaught(guildId, 10);
      if (players.length === 0) {
        await interaction.editReply({ embeds: [errorEmbed(m.x1_top_empty_title({}, { locale }), m.x1_top_empty_fish({}, { locale }))] });
        return;
      }
      embed.setTitle(m.x1_top_title_fish({guild: interaction.guild?.name ?? ''}, { locale }));
      embed.setDescription(
        players.map((p, i) =>
          m.x1_top_line_fish({medal: medal(i), id: p.userId, count: p.totalFishCaught, level: p.level}, { locale })
        ).join('\n')
      );
    }

    await interaction.editReply({ embeds: [embed] });
  } catch (err: unknown) {
    const errMsg = publicErrorMessage(err, m.x1_top_load_error({}, { locale }));
    await interaction.editReply({ embeds: [errorEmbed(m.x1_top_error_title({}, { locale }), errMsg)] });
  }
}

export const topCommand = { data, execute } satisfies SlashCommandDefinition;
