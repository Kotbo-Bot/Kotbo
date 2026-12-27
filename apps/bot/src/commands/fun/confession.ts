import type { SlashCommandDefinition } from '../../commands.js';
import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { errorEmbed, successEmbed } from '../../utils/embeds.js';
import { getEffectiveLocale } from '../../utils/i18n.js';
import { normalizeConfessionCooldown } from '../../services/features/confessionPolicy.js';
import {
  checkConfessionSettings,
  findConfessionByNumber,
  loadConfessionConfig,
  removeConfessionTarget,
  revealAuthor,
  saveConfessionConfig,
} from '../../services/features/confessionService.js';
import { openConfessionForm, removalMessage, revealedMessage } from '../../services/features/confessionInteractions.js';
import * as m from '../../lib/paraglide/messages.js';

const data = new SlashCommandBuilder()
  .setName('confession')
  .setNameLocalizations({ fr: 'confession' })
  .setDescription('Anonymous confessions')
  .setDescriptionLocalizations({ fr: 'Confessions anonymes' })
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName('send')
      .setNameLocalizations({ fr: 'envoyer' })
      .setDescription('Write a confession (hidden from members; an admin can find the author)')
      .setDescriptionLocalizations({ fr: "Écrire une confession (masquée aux membres, un admin peut retrouver l'auteur)" })
  )
  .addSubcommand((sub) =>
    sub
      .setName('setup')
      .setNameLocalizations({ fr: 'salon' })
      .setDescription('Choose the confession channel (admin)')
      .setDescriptionLocalizations({ fr: 'Choisir le salon des confessions (admin)' })
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setNameLocalizations({ fr: 'salon' })
          .setDescription('Public channel')
          .setDescriptionLocalizations({ fr: 'Salon public' })
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      )
      .addChannelOption((o) =>
        o
          .setName('log')
          .setDescription('Private staff channel for the log')
          .setDescriptionLocalizations({ fr: 'Salon privé du staff pour le journal' })
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(false),
      )
      .addIntegerOption((o) =>
        o
          .setName('cooldown')
          .setNameLocalizations({ fr: 'delai' })
          .setDescription('Seconds between two confessions from the same member (0 = none)')
          .setDescriptionLocalizations({ fr: "Secondes entre deux confessions d'un même membre (0 = aucun)" })
          .setMinValue(0)
          .setMaxValue(86_400)
          .setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('reveal')
      .setNameLocalizations({ fr: 'reveler' })
      .setDescription('Reveal the author of a confession (admin)')
      .setDescriptionLocalizations({ fr: "Révéler l'auteur d'une confession (admin)" })
      .addIntegerOption((o) =>
        o
          .setName('number')
          .setNameLocalizations({ fr: 'numero' })
          .setDescription('Confession number')
          .setDescriptionLocalizations({ fr: 'Numéro de la confession' })
          .setMinValue(1)
          .setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('delete')
      .setNameLocalizations({ fr: 'supprimer' })
      .setDescription('Remove a published confession (admin)')
      .setDescriptionLocalizations({ fr: 'Retirer une confession publiée (admin)' })
      .addIntegerOption((o) =>
        o
          .setName('number')
          .setNameLocalizations({ fr: 'numero' })
          .setDescription('Confession number')
          .setDescriptionLocalizations({ fr: 'Numéro de la confession' })
          .setMinValue(1)
          .setRequired(true),
      ),
  );

const SETTINGS_ERRORS = {
  channel_unavailable: m.conf_err_channel_unavailable,
  log_unavailable: m.conf_err_log_unavailable,
  log_not_private: m.conf_err_log_not_private,
  log_required: m.conf_err_log_required,
} as const;

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const sub = interaction.options.getSubcommand();
  if (sub === 'send') return openConfessionForm(interaction);

  const locale = await getEffectiveLocale(interaction);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const fail = (text: string) => interaction.editReply({ embeds: [errorEmbed(m.conf_title_plain({}, { locale }), text)] });
  const succeed = (text: string) => interaction.editReply({ embeds: [successEmbed(m.conf_title_plain({}, { locale }), text)] });

  if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
    await fail(m.conf_err_admin_only({}, { locale }));
    return;
  }

  if (sub === 'setup') {
    const current = await loadConfessionConfig(interaction.guildId);
    const config = {
      ...current,
      channelId: interaction.options.getChannel('channel', true).id,
      logChannelId: interaction.options.getChannel('log')?.id ?? current.logChannelId,
      cooldownSeconds: normalizeConfessionCooldown(interaction.options.getInteger('cooldown')) ?? current.cooldownSeconds,
    };
    const error = await checkConfessionSettings(interaction.guild, config);
    if (error) {
      await fail(SETTINGS_ERRORS[error]({}, { locale }));
      return;
    }
    await saveConfessionConfig(interaction.guildId, config);
    await succeed(m.conf_setup_done({
      channel: `<#${config.channelId}>`,
      log: config.logChannelId ? `<#${config.logChannelId}>` : '-',
      cooldown: config.cooldownSeconds,
    }, { locale }));
    return;
  }

  const target = await findConfessionByNumber(interaction.guildId, interaction.options.getInteger('number', true));
  if (!target) {
    await fail(m.conf_err_not_found({}, { locale }));
    return;
  }

  if (sub === 'delete') {
    const outcome = await removeConfessionTarget(interaction.guild, target, interaction.user.id);
    await (outcome === 'deleted' ? succeed : fail)(removalMessage(outcome, locale));
    return;
  }

  const found = await revealAuthor(interaction.guild, target, interaction.user.id, null);
  await (found
    ? succeed(revealedMessage(found, locale))
    : fail(m.conf_err_not_found({}, { locale })));
}

export const confessionCommand = { data, execute } satisfies SlashCommandDefinition;
