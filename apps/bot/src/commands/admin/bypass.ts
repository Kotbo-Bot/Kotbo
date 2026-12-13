import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import type { SlashCommandDefinition } from '../../commands.js';
import { errorEmbed, infoEmbed, successEmbed } from '../../utils/embeds.js';
import { grantBotBypass, listBotBypasses } from '../../services/moderation/autoModService.js';
import { resolveEventLogChannel } from '../../utils/logDispatch.js';
import * as m from '../../lib/paraglide/messages.js';
import { getEffectiveLocale } from '../../utils/i18n.js';

const data = new SlashCommandBuilder()
  .setName('bypass')
  .setDescription('One-time exemptions from the security filters')
  .setDescriptionLocalizations({ fr: 'Exemptions ponctuelles des protections' })
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((sub) =>
    sub
      .setName('bot')
      .setDescription('Let a bot join once within 10 minutes without being kicked (owner only)')
      .setDescriptionLocalizations({ fr: 'Laisse un bot rejoindre une fois dans les 10 minutes sans être expulsé (propriétaire)' })
      .addUserOption((opt) =>
        opt
          .setName('bot')
          .setDescription('Bot to allow (empty: list the bots currently allowed)')
          .setDescriptionLocalizations({ fr: 'Bot à autoriser (vide : liste des bots autorisés)' })));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const guild = interaction.guild;
  const locale = await getEffectiveLocale(interaction);
  // Comme l'ajout de bots en mode sécurisé, l'exemption est réservée au propriétaire.
  if (interaction.user.id !== guild.ownerId) {
    await interaction.reply({ embeds: [errorEmbed(m.x1_bypass_owner_title({}, { locale }), m.x1_bypass_owner_body({}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }

  const bot = interaction.options.getUser('bot');
  if (!bot) {
    const grants = Object.entries(await listBotBypasses(guild.id));
    await interaction.reply({
      embeds: [
        infoEmbed(
          m.x1_bypass_list_title({}, { locale }),
          grants.length === 0
            ? m.x1_bypass_list_empty({}, { locale })
            : grants.map(([id, g]) => m.x1_bypass_list_line({id, ts: Math.floor(g.expiresAt / 1000)}, { locale })).join('\n'),
        ),
      ],
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }
  if (!bot.bot) {
    await interaction.reply({ embeds: [errorEmbed(m.x1_bypass_not_bot_title({}, { locale }), m.x1_bypass_not_bot_body({user: `${bot}`}, { locale }))], flags: [MessageFlags.Ephemeral] });
    return;
  }

  const expiresAt = await grantBotBypass(guild.id, bot.id, interaction.user.id);
  const until = `<t:${Math.floor(expiresAt.getTime() / 1000)}:R>`;
  await interaction.reply({
    embeds: [successEmbed(m.x1_bypass_granted_title({}, { locale }), m.x1_bypass_granted_body({bot: `${bot}`, until}, { locale }))],
    flags: [MessageFlags.Ephemeral],
  });

  const log = await resolveEventLogChannel(guild, 'security_anti_bot', 'Bypass');
  await log?.send({ content: m.x1_bypass_log({userId: interaction.user.id, tag: bot.tag, botId: bot.id, until}, { locale }), allowedMentions: { parse: [] } }).catch(() => null);
}

export const bypassCommand: SlashCommandDefinition = { data, execute };
