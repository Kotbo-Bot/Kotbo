import type { SlashCommandDefinition } from '../../commands.js';
import { SlashCommandBuilder, type ChatInputCommandInteraction, EmbedBuilder, MessageFlags } from 'discord.js';
import prisma from '../../utils/db.js';
import { getOrCreateRpgProfile, getOrCreateEconomyConfig, registerGambleAttempt, takeBet, creditBalance } from '../../services/features/economyService.js';
import { errorEmbed, COLORS } from '../../utils/embeds.js';
import { getCommandMetadata, getEffectiveLocale } from '../../utils/i18n.js';
import { E } from '../../utils/emojis.js';
import * as m from '../../lib/paraglide/messages.js';
import { localizedErrorMessage } from '../../utils/publicError.js';

const meta = getCommandMetadata('b3_roulette');
const SHOT_DAMAGE = 50;

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addIntegerOption(option =>
    option
      .setName('mise')
      .setDescription(m.b3_roulette_opt_mise({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.b3_roulette_opt_mise({}, { locale: 'fr' }) })
      .setRequired(true)
      .setMinValue(1)
  );

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const userId = interaction.user.id;
  const bet = interaction.options.getInteger('mise', true);
  const locale = await getEffectiveLocale(interaction);

  try {
    const config = await getOrCreateEconomyConfig(guildId);
    if (!config.enabled) {
      await interaction.reply({
        embeds: [errorEmbed(m.b3_module_disabled_title({}, { locale }), m.b3_economy_disabled_desc({}, { locale }))],
        flags: [MessageFlags.Ephemeral]
      });
      return;
    }

    const profile = await getOrCreateRpgProfile(guildId, userId);
    if (profile.balance < bet) {
      await interaction.reply({
        embeds: [errorEmbed(m.b3_dice_insufficient_title({}, { locale }), m.b3_dice_insufficient_desc({ bet, balance: profile.balance, coins: E.coins }, { locale }))],
        flags: [MessageFlags.Ephemeral]
      });
      return;
    }

    if (profile.health <= 0) {
      await interaction.reply({
        embeds: [errorEmbed(m.b3_roulette_no_health_title({}, { locale }), m.b3_roulette_no_health_desc({}, { locale }))],
        flags: [MessageFlags.Ephemeral]
      });
      return;
    }

    await registerGambleAttempt(guildId, userId, bet);

    // Mise prise d'avance par une écriture conditionnelle, gain versé par incrément : voir takeBet.
    if (!(await takeBet(profile.id, bet))) {
      await interaction.reply({
        embeds: [errorEmbed(m.b3_dice_insufficient_title({}, { locale }), m.b3_roulette_insufficient_now_desc({ bet, coins: E.coins }, { locale }))],
        flags: [MessageFlags.Ephemeral]
      });
      return;
    }

    // Roll chamber (1 to 6)
    const firedChamber = 1;
    const rolledChamber = Math.floor(Math.random() * 6) + 1;

    const isShot = rolledChamber === firedChamber;
    let netGain = 0;
    let newHp = profile.health;
    let resultMessage = '';
    let embedColor = COLORS.success;

    if (isShot) {
      netGain = -bet;
      newHp = Math.max(0, profile.health - SHOT_DAMAGE);
      resultMessage = m.b3_roulette_shot({ icon: E.fire, damage: SHOT_DAMAGE }, { locale });
      embedColor = COLORS.danger;
    } else {
      // Survives: wins 1.2x their bet (20% gain)
      netGain = Math.floor(bet * 1.2) - bet;
      resultMessage = m.b3_roulette_click({ icon: E.rpgFight }, { locale });
      embedColor = COLORS.success;
    }

    const newBalance = await creditBalance(profile.id, bet + netGain, bet);

    // Les PV aussi s'écrivent sans repartir d'une lecture périmée : une potion bue pendant
    // la partie n'est pas effacée. Un reste inférieur aux dégâts tombe à zéro.
    if (isShot) {
      const hurt = await prisma.rpgProfile.updateMany({
        where: { id: profile.id, health: { gte: SHOT_DAMAGE } },
        data: { health: { decrement: SHOT_DAMAGE } },
      });
      if (hurt.count === 0) {
        await prisma.rpgProfile.updateMany({ where: { id: profile.id, health: { lt: SHOT_DAMAGE } }, data: { health: 0 } });
      }
    }

    const embed = new EmbedBuilder()
      .setTitle(m.b3_roulette_title({ icon: E.rpgFight }, { locale }))
      .setDescription(m.b3_roulette_desc({
        bet,
        currency: config.currencyEmoji,
        chamber: rolledChamber,
        result: resultMessage,
        gain: `${netGain >= 0 ? '+' : ''}${netGain}`,
        balance: newBalance,
        hp: newHp,
        maxHp: profile.maxHealth,
        hpIcon: E.rpgHp,
      }, { locale }))
      .setColor(embedColor)
      .setTimestamp();

    if (newHp <= 0 && isShot) {
      embed.addFields({ name: m.b3_roulette_ko_name({ icon: E.error }, { locale }), value: m.b3_roulette_ko_value({}, { locale }) });
    }

    await interaction.reply({ embeds: [embed] });
  } catch (err: unknown) {
    await interaction.reply({
      embeds: [errorEmbed(m.b3_error_title({}, { locale }), localizedErrorMessage(err, locale, m.b3_roulette_error({}, { locale })))],
      flags: [MessageFlags.Ephemeral]
    });
  }
}

export const rouletteCommand = { data, execute } satisfies SlashCommandDefinition;
