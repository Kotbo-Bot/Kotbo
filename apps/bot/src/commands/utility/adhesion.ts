import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction, type GuildMember } from 'discord.js';
import type { SlashCommandDefinition } from '../../commands.js';
import { getCommandMetadata, getEffectiveLocale } from '../../utils/i18n.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import * as m from '../../lib/paraglide/messages.js';
import { claimOrder, type ClaimOutcome } from '../../services/integrations/helloAssoService.js';

/** /adhesion : rattache un paiement HelloAsso à celui qui en détient le reçu. */

const MAX_ATTEMPTS_PER_HOUR = 5;
const attempts = new Map<string, number[]>();

function tooManyAttempts(key: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(key) ?? []).filter((t) => now - t < 3_600_000);
  recent.push(now);
  attempts.set(key, recent);
  return recent.length > MAX_ATTEMPTS_PER_HOUR;
}

const meta = getCommandMetadata('adh_cmd');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addStringOption((o) =>
    o
      .setName('order')
      .setDescription(m.adh_opt_order_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.adh_opt_order_desc({}, { locale: 'fr' }) })
      .setRequired(true)
      .setMaxLength(20),
  )
  .addStringOption((o) =>
    o
      .setName('email')
      .setDescription(m.adh_opt_email_desc({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.adh_opt_email_desc({}, { locale: 'fr' }) })
      .setRequired(true)
      .setMaxLength(200),
  );

const ANSWERS: Record<ClaimOutcome, typeof m.adh_attached> = {
  'not-configured': m.adh_not_configured,
  'not-ready': m.adh_not_ready,
  'not-found': m.adh_not_found,
  'already-claimed': m.adh_already_claimed,
  attached: m.adh_attached,
};

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ content: m.adh_guild_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }
  if (tooManyAttempts(`${interaction.guildId}:${interaction.user.id}`)) {
    await interaction.reply({ content: m.adh_too_many({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  try {
    const outcome = await claimOrder(
      interaction.member as GuildMember,
      interaction.options.getString('order', true).trim(),
      interaction.options.getString('email', true),
    );
    await interaction.editReply(ANSWERS[outcome]({}, { locale }));
  } catch (err) {
    await interaction.editReply(publicErrorMessage(err, m.adh_error({}, { locale })));
  }
}

export const adhesionCommand = { data, execute } satisfies SlashCommandDefinition;
