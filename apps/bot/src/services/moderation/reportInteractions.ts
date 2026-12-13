/**
 * Interactions des signalements : fenêtre d'envoi, boutons Accepter/Refuser
 * de l'incident et fenêtre de la note de refus.
 */
import {
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type MessageContextMenuCommandInteraction,
  type ModalSubmitInteraction,
  type UserContextMenuCommandInteraction,
} from 'discord.js';
import { getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import * as m from '../../lib/paraglide/messages.js';
import { getRaidProtectionConfig } from './raidProtectionService.js';
import { categoryLabel, createMemberReport, isTrustedReporter, settleIncident, type CreateReportResult } from './reportService.js';
import { REFUSAL_NOTE_MAX, REPORT_CATEGORIES, REPORT_REASON_MAX } from './reportIncidentPolicy.js';

const SNOWFLAKE = /^\d{17,20}$/;

export function describeReportError(result: Extract<CreateReportResult, { ok: false }>, locale: BotLocale): string {
  switch (result.error) {
    case 'DISABLED':
      return m.b2_report_err_disabled({}, { locale });
    case 'NO_CHANNEL':
      return m.b2_report_err_no_channel({}, { locale });
    case 'SELF_REPORT':
      return m.b2_report_err_self({}, { locale });
    case 'COOLDOWN':
      return m.b2_report_err_cooldown({ sec: result.retryInSec ?? 0 }, { locale });
    case 'BLOCKED':
      return m.rpi_err_blocked({}, { locale });
  }
}

/** Ouvre la fenêtre de signalement : raison, « que signales-tu » (profil) et action (rôle de confiance). */
export async function showReportModal(
  interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction | UserContextMenuCommandInteraction,
  target: { id: string; username: string },
  context: { channelId?: string; messageId?: string; prefill?: string | null } = {},
): Promise<void> {
  if (!interaction.guild) return;
  const locale = await getEffectiveLocale(interaction);
  const config = await getRaidProtectionConfig(interaction.guild.id);
  const trusted = await isTrustedReporter(interaction.guild, interaction.user.id, config);

  const modal = new ModalBuilder()
    .setCustomId(`report_form:${target.id}:${context.channelId ?? '0'}:${context.messageId ?? '0'}`)
    .setTitle(
      context.messageId
        ? m.b2_report_modal_title({}, { locale })
        : m.rpi_modal_title_member({ user: target.username.slice(0, 24) }, { locale }),
    );

  if (!context.messageId) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('category')
      .addOptions(
        REPORT_CATEGORIES.filter((c) => c !== 'MESSAGE').map((c) => ({ label: categoryLabel(c, locale), value: c, default: c === 'PROFILE' })),
      );
    modal.addLabelComponents(new LabelBuilder().setLabel(m.rpi_modal_category_label({}, { locale })).setStringSelectMenuComponent(select));
  }

  const reason = new TextInputBuilder()
    .setCustomId('reason')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(REPORT_REASON_MAX)
    .setRequired(true)
    .setPlaceholder(m.b2_report_modal_placeholder({}, { locale }));
  if (context.prefill) reason.setValue(context.prefill.slice(0, REPORT_REASON_MAX));
  modal.addLabelComponents(new LabelBuilder().setLabel(m.b2_report_modal_label({}, { locale })).setTextInputComponent(reason));

  if (trusted) {
    const action = new StringSelectMenuBuilder()
      .setCustomId('action')
      .addOptions(
        { label: m.rpi_action_normal({}, { locale }), value: 'NORMAL', default: true },
        { label: m.rpi_action_urgent({}, { locale }), value: 'URGENT' },
        { label: m.rpi_action_preventive({}, { locale }), value: 'PREVENTIVE' },
      );
    modal.addLabelComponents(new LabelBuilder().setLabel(m.rpi_modal_action_label({}, { locale })).setStringSelectMenuComponent(action));
  }

  await interaction.showModal(modal);
}

/** Envoi de la fenêtre `report_form:` (et de l'ancienne `report_modal:`). */
export async function handleReportFormSubmit(interaction: ModalSubmitInteraction): Promise<void> {
  if (!interaction.guild) return;
  const [, targetId, rawChannelId, rawMessageId] = interaction.customId.split(':');
  if (!targetId || !SNOWFLAKE.test(targetId)) return;
  const channelId = rawChannelId && SNOWFLAKE.test(rawChannelId) ? rawChannelId : undefined;
  const messageId = rawMessageId && SNOWFLAKE.test(rawMessageId) ? rawMessageId : undefined;
  const locale = await getEffectiveLocale(interaction);

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

  const fields = interaction.fields;
  const reason = fields.getTextInputValue('reason');
  const category = fields.fields.has('category') ? fields.getStringSelectValues('category')[0] : undefined;
  const action = fields.fields.has('action') ? fields.getStringSelectValues('action')[0] : 'NORMAL';

  // Contenu du message signalé, pour le contexte staff.
  let messageContent: string | undefined;
  if (channelId && messageId) {
    const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
    if (channel?.isTextBased()) {
      const message = await channel.messages.fetch(messageId).catch(() => null);
      messageContent = message?.content || undefined;
    }
  }

  try {
    const result = await createMemberReport({
      client: interaction.client,
      guild: interaction.guild,
      reporter: interaction.user,
      targetId,
      reason,
      category: category as never,
      urgent: action === 'URGENT' || action === 'PREVENTIVE',
      preventive: action === 'PREVENTIVE',
      channelId,
      messageId,
      messageContent,
    });
    if (!result.ok) {
      await interaction.editReply({ content: `❌ ${describeReportError(result, locale)}` });
      return;
    }
    const lines = [`✅ ${m.b2_report_sent_desc({}, { locale })}`];
    if (result.merged) lines.push(m.rpi_sent_merged({}, { locale }));
    if (result.preventive) lines.push(m.rpi_sent_preventive({}, { locale }));
    await interaction.editReply({ content: lines.join('\n') });
  } catch (err) {
    await interaction.editReply({ content: `❌ ${publicErrorMessage(err, m.rpi_err_generic({}, { locale }), 'Reports')}` });
  }
}

/** Boutons `rprot:incident_accept|incident_refuse:<id>` (permission vérifiée par l'appelant). */
export async function handleIncidentButton(interaction: ButtonInteraction, action: string, incidentId: string): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (action === 'incident_refuse') {
    const note = new TextInputBuilder()
      .setCustomId('note')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(REFUSAL_NOTE_MAX)
      .setRequired(false)
      .setPlaceholder(m.rpi_refuse_note_placeholder({}, { locale }));
    await interaction.showModal(
      new ModalBuilder()
        .setCustomId(`incident_refuse:${incidentId}`)
        .setTitle(m.rpi_refuse_modal_title({}, { locale }))
        .addLabelComponents(new LabelBuilder().setLabel(m.rpi_refuse_note_label({}, { locale })).setTextInputComponent(note)),
    );
    return;
  }
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  await settle(interaction, incidentId, true, null, locale);
}

export async function handleIncidentRefuseModal(interaction: ModalSubmitInteraction): Promise<void> {
  const incidentId = interaction.customId.split(':')[1] ?? '';
  const locale = await getEffectiveLocale(interaction);
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  await settle(interaction, incidentId, false, interaction.fields.getTextInputValue('note') || null, locale);
}

async function settle(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  incidentId: string,
  accepted: boolean,
  note: string | null,
  locale: BotLocale,
): Promise<void> {
  try {
    const incident = await settleIncident({
      client: interaction.client,
      guildId: interaction.guildId ?? '',
      incidentId,
      outcome: accepted ? 'ACCEPTED' : 'REFUSED',
      moderator: { id: interaction.user.id, tag: interaction.user.tag },
      note,
    });
    await interaction.editReply({
      content: !incident
        ? m.rpi_already_handled({}, { locale })
        : accepted
          ? m.rpi_done_accepted({}, { locale })
          : m.rpi_done_refused({}, { locale }),
    });
  } catch (err) {
    await interaction.editReply({ content: `❌ ${publicErrorMessage(err, m.rpi_err_generic({}, { locale }), 'Reports')}` });
  }
}
