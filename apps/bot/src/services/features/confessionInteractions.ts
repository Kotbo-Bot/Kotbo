import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  CheckboxBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  RadioGroupBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type MenuActionItemInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { ActionInteraction } from '../../utils/actionMenu.js';
import { getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import type { ConfessionTarget } from './confessionMessages.js';
import { CONFESSION_MAX_LENGTH } from './confessionPolicy.js';
import {
  CONFESSION_MODULE,
  loadConfessionConfig,
  loadConfessionTarget,
  removeConfessionTarget,
  reportTarget,
  revealAuthor,
  reviewConfession,
  setRepliesOpen,
  submitConfession,
  submitReply,
  type ConfessionFailure,
  type RemovalOutcome,
} from './confessionService.js';

const CONTENT_FIELD = 'content';
const REPLIES_FIELD = 'replies';
const SENSITIVE_FIELD = 'sensitive';
const NOTIFY_FIELD = 'notify';
const REASON_FIELD = 'reason';
/** Le formulaire annonçait que le staff verrait le nom. */
const NOTIFIED = 'staff';
const NOT_NOTIFIED = 'admin';

type AnyInteraction = ActionInteraction | ModalSubmitInteraction | ChatInputCommandInteraction;
type CachedClick = ButtonInteraction<'cached'> | MenuActionItemInteraction<'cached'>;
type CachedModal = ModalSubmitInteraction<'cached'>;

const can = (interaction: AnyInteraction, permission: bigint) => interaction.memberPermissions?.has(permission) ?? false;
const isAdmin = (interaction: AnyInteraction) => can(interaction, PermissionFlagsBits.Administrator);
const isModerator = (interaction: AnyInteraction) => can(interaction, PermissionFlagsBits.ManageMessages);

function parseTarget(kind: string | undefined, id: string | undefined): ConfessionTarget | null {
  return (kind === 'c' || kind === 'r') && id ? { kind, id } : null;
}

const ephemeral = (interaction: AnyInteraction, content: string) =>
  interaction.reply({ content, flags: [MessageFlags.Ephemeral], allowedMentions: { parse: [] } });

function contentLabel(label: string, showAuthor: boolean, locale: BotLocale): LabelBuilder {
  return new LabelBuilder()
    .setLabel(label)
    .setDescription(showAuthor ? m.conf_notice_staff({}, { locale }) : m.conf_notice_admin({}, { locale }))
    .setTextInputComponent(new TextInputBuilder()
      .setCustomId(CONTENT_FIELD)
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true)
      .setMaxLength(CONFESSION_MAX_LENGTH));
}

export async function openConfessionForm(interaction: ActionInteraction | ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId) return;
  const [locale, config] = await Promise.all([getEffectiveLocale(interaction), loadConfessionConfig(interaction.guildId)]);
  if (!config.channelId) {
    await ephemeral(interaction, m.conf_err_not_configured({}, { locale }));
    return;
  }
  const replies = new RadioGroupBuilder().setCustomId(REPLIES_FIELD).setRequired(true).addOptions(
    { label: m.conf_form_replies_open({}, { locale }), value: 'open', default: true },
    { label: m.conf_form_replies_closed({}, { locale }), value: 'closed' },
  );
  await interaction.showModal(new ModalBuilder()
    .setCustomId(`confess:form:${config.showAuthor ? NOTIFIED : NOT_NOTIFIED}`)
    .setTitle(m.conf_form_title({}, { locale }))
    .addLabelComponents(
      contentLabel(m.conf_form_content({}, { locale }), config.showAuthor, locale),
      new LabelBuilder().setLabel(m.conf_form_replies({}, { locale })).setRadioGroupComponent(replies),
      new LabelBuilder()
        .setLabel(m.conf_sensitive({}, { locale }))
        .setDescription(m.conf_form_sensitive_hint({}, { locale }))
        .setCheckboxComponent(new CheckboxBuilder().setCustomId(SENSITIVE_FIELD).setDefault(false)),
      new LabelBuilder()
        .setLabel(m.conf_form_notify({}, { locale }))
        .setDescription(m.conf_form_notify_hint({}, { locale }))
        .setCheckboxComponent(new CheckboxBuilder().setCustomId(NOTIFY_FIELD).setDefault(false)),
    ));
}

async function openReplyForm(interaction: CachedClick, confessionId: string, locale: BotLocale): Promise<void> {
  const [config, loaded] = await Promise.all([
    loadConfessionConfig(interaction.guildId),
    loadConfessionTarget(interaction.guildId, { kind: 'c', id: confessionId }),
  ]);
  if (!loaded || loaded.confession.deletedAt || !loaded.confession.repliesOpen) {
    await ephemeral(interaction, m.conf_err_closed({}, { locale }));
    return;
  }
  await interaction.showModal(new ModalBuilder()
    .setCustomId(`confess:replyform:${confessionId}:${config.showAuthor ? NOTIFIED : NOT_NOTIFIED}`)
    .setTitle(m.conf_reply_title({ number: loaded.confession.number }, { locale }))
    .addLabelComponents(contentLabel(m.conf_reply_content({}, { locale }), config.showAuthor, locale)));
}

async function openManageMenu(interaction: CachedClick, target: ConfessionTarget, locale: BotLocale): Promise<void> {
  const loaded = await loadConfessionTarget(interaction.guildId, target);
  if (!loaded || loaded.entry.deletedAt) {
    await ephemeral(interaction, m.conf_err_not_found({}, { locale }));
    return;
  }
  const isAuthor = loaded.entry.authorId === interaction.user.id;
  const action = (name: string, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(`confess:${name}:${target.kind}:${target.id}`).setLabel(label).setStyle(style);

  const buttons: ButtonBuilder[] = [];
  if (isAuthor && loaded.kind === 'c') {
    buttons.push(loaded.confession.repliesOpen
      ? action('close', m.conf_btn_close({}, { locale }))
      : action('open', m.conf_btn_open({}, { locale })));
  }
  if (isAuthor || isModerator(interaction)) buttons.push(action('delete', m.conf_btn_delete({}, { locale }), ButtonStyle.Danger));
  if (isAdmin(interaction)) buttons.push(action('reveal', m.conf_btn_reveal({}, { locale })));
  if (buttons.length === 0) {
    await ephemeral(interaction, m.conf_err_not_yours({}, { locale }));
    return;
  }
  await interaction.reply({
    content: m.conf_manage_text({}, { locale }),
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)],
    flags: [MessageFlags.Ephemeral],
  });
}

async function openRevealForm(interaction: CachedClick, target: ConfessionTarget, locale: BotLocale): Promise<void> {
  if (!isAdmin(interaction)) {
    await ephemeral(interaction, m.conf_err_admin_only({}, { locale }));
    return;
  }
  await interaction.showModal(new ModalBuilder()
    .setCustomId(`confess:revealform:${target.kind}:${target.id}`)
    .setTitle(m.conf_btn_reveal({}, { locale }))
    .addLabelComponents(new LabelBuilder()
      .setLabel(m.conf_reveal_reason({}, { locale }))
      .setDescription(m.conf_reveal_notice({}, { locale }))
      .setTextInputComponent(new TextInputBuilder()
        .setCustomId(REASON_FIELD)
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setMaxLength(300))));
}

async function openReportForm(interaction: CachedClick, target: ConfessionTarget, locale: BotLocale): Promise<void> {
  await interaction.showModal(new ModalBuilder()
    .setCustomId(`confess:reportform:${target.kind}:${target.id}`)
    .setTitle(m.conf_btn_report({}, { locale }))
    .addLabelComponents(new LabelBuilder()
      .setLabel(m.conf_report_reason({}, { locale }))
      .setDescription(m.conf_report_notice({}, { locale }))
      .setTextInputComponent(new TextInputBuilder()
        .setCustomId(REASON_FIELD)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(300))));
}

export function removalMessage(outcome: RemovalOutcome, locale: BotLocale): string {
  return {
    deleted: m.conf_removed,
    message_kept: m.conf_removed_message_kept,
    not_found: m.conf_err_not_found,
    already_deleted: m.conf_err_already_removed,
  }[outcome]({}, { locale });
}

export function revealedMessage(found: { authorId: string; content: string }, locale: BotLocale): string {
  return m.conf_revealed({ author: `<@${found.authorId}>`, content: found.content.slice(0, 500).replace(/\n/g, '\n> ') }, { locale });
}

async function remove(interaction: CachedClick, target: ConfessionTarget, locale: BotLocale): Promise<void> {
  const loaded = await loadConfessionTarget(interaction.guildId, target);
  if (loaded?.entry.authorId !== interaction.user.id && !isModerator(interaction)) {
    await ephemeral(interaction, m.conf_err_not_yours({}, { locale }));
    return;
  }
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  await interaction.editReply(removalMessage(await removeConfessionTarget(interaction.guild, target, interaction.user.id), locale));
}

async function review(interaction: CachedClick, confessionId: string, approve: boolean, locale: BotLocale): Promise<void> {
  if (!isModerator(interaction)) {
    await ephemeral(interaction, m.conf_err_staff_only({}, { locale }));
    return;
  }
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const result = await reviewConfession(interaction.guild, confessionId, approve, interaction.user.id, interaction.channelId);
  await interaction.editReply({
    approved: m.conf_review_approved,
    refused: m.conf_review_refused,
    already_decided: m.conf_review_already,
    send_failed: m.conf_err_send_failed,
  }[result.outcome]({}, { locale }));
  if ('journal' in result) await interaction.message.edit(result.journal).catch(() => undefined);
}

async function toggleReplies(interaction: CachedClick, confessionId: string, open: boolean, locale: BotLocale): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const done = await setRepliesOpen(interaction.guild, confessionId, interaction.user.id, open);
  await interaction.editReply(done
    ? (open ? m.conf_replies_opened : m.conf_replies_closed)({}, { locale })
    : m.conf_err_not_yours({}, { locale }));
}

async function refuseIfUnavailable(interaction: AnyInteraction, locale: BotLocale): Promise<boolean> {
  if (interaction.inCachedGuild() && (await isModuleEnabled(interaction.guildId, CONFESSION_MODULE))) return false;
  await ephemeral(interaction, m.conf_err_module_off({}, { locale }));
  return true;
}

export async function handleConfessionButton(interaction: ActionInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (await refuseIfUnavailable(interaction, locale) || !interaction.inCachedGuild()) return;

  const [, action, kind, id] = interaction.customId.split(':');
  if (action === 'new') return openConfessionForm(interaction);

  const target = parseTarget(kind, id);
  if (!target) return;
  switch (action) {
    case 'reply': return openReplyForm(interaction, target.id, locale);
    // Anciens messages : les actions du staff sont désormais dans le menu.
    case 'manage': return openManageMenu(interaction, target, locale);
    case 'delete':
    case 'remove': return remove(interaction, target, locale);
    case 'reveal': return openRevealForm(interaction, target, locale);
    case 'report': return openReportForm(interaction, target, locale);
    case 'open': return toggleReplies(interaction, target.id, true, locale);
    case 'close': return toggleReplies(interaction, target.id, false, locale);
    case 'approve': return review(interaction, target.id, true, locale);
    case 'refuse': return review(interaction, target.id, false, locale);
  }
}

function failureMessage(failure: ConfessionFailure, locale: BotLocale): string {
  if (failure.reason === 'cooldown') {
    return m.conf_err_cooldown({ when: `<t:${Math.floor(Date.now() / 1000) + (failure.retryInSeconds ?? 0)}:R>` }, { locale });
  }
  if (failure.reason === 'too_long') return m.conf_err_too_long({ max: CONFESSION_MAX_LENGTH }, { locale });
  return {
    empty: m.conf_err_empty,
    blocked: m.conf_err_blocked,
    mention: m.conf_err_mention,
    not_configured: m.conf_err_not_configured,
    review_unavailable: m.conf_err_review_unavailable,
    send_failed: m.conf_err_send_failed,
    closed: m.conf_err_closed,
  }[failure.reason]({}, { locale });
}

/** Un refus rend son texte au membre, qui n'a plus la fenêtre pour le reprendre. */
async function answerFailure(interaction: CachedModal, failure: ConfessionFailure, content: string, locale: BotLocale): Promise<void> {
  const text = failureMessage(failure, locale);
  const draft = failure.reason === 'blocked' || !content.trim() ? '' : `\n\n${m.conf_draft({}, { locale })}\n${content}`;
  await interaction.editReply({ content: `${text}${draft}`, allowedMentions: { parse: [] } });
}

async function submitForm(interaction: CachedModal, authorNotified: boolean, locale: BotLocale): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const content = interaction.fields.getTextInputValue(CONTENT_FIELD);
  const repliesOpen = interaction.fields.getRadioGroup(REPLIES_FIELD, true) !== 'closed';
  const sensitive = interaction.fields.getCheckbox(SENSITIVE_FIELD);
  // Un formulaire ouvert avant la mise à jour n'a pas cette case.
  const notifyReplies = interaction.fields.fields.has(NOTIFY_FIELD) && interaction.fields.getCheckbox(NOTIFY_FIELD);
  const result = await submitConfession(interaction.guild, await loadConfessionConfig(interaction.guildId), interaction.user.id, {
    content, repliesOpen, sensitive, notifyReplies, authorNotified,
  });
  if (!result.ok) return answerFailure(interaction, result, content, locale);
  await interaction.editReply(result.pending
    ? m.conf_sent_pending({ number: result.number }, { locale })
    : m.conf_sent({ number: result.number }, { locale }));
}

async function submitReplyForm(interaction: CachedModal, confessionId: string, authorNotified: boolean, locale: BotLocale): Promise<void> {
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const content = interaction.fields.getTextInputValue(CONTENT_FIELD);
  const result = await submitReply(interaction.guild, await loadConfessionConfig(interaction.guildId), interaction.user.id, confessionId, {
    content, authorNotified,
  });
  if (!result.ok) return answerFailure(interaction, result, content, locale);
  await interaction.editReply(m.conf_reply_sent({ mask: result.mask }, { locale }));
}

async function submitReveal(interaction: CachedModal, target: ConfessionTarget, locale: BotLocale): Promise<void> {
  if (!isAdmin(interaction)) {
    await ephemeral(interaction, m.conf_err_admin_only({}, { locale }));
    return;
  }
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const reason = interaction.fields.getTextInputValue(REASON_FIELD).trim() || null;
  const found = await revealAuthor(interaction.guild, target, interaction.user.id, reason);
  await interaction.editReply({
    content: found
      ? revealedMessage(found, locale)
      : m.conf_err_not_found({}, { locale }),
    allowedMentions: { parse: [] },
  });
}

async function submitReport(interaction: CachedModal, target: ConfessionTarget, locale: BotLocale): Promise<void> {
  const reason = interaction.fields.getTextInputValue(REASON_FIELD).trim();
  if (!reason) {
    await ephemeral(interaction, m.conf_err_reason_empty({}, { locale }));
    return;
  }
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const outcome = await reportTarget(interaction.guild, target, interaction.user.id, reason);
  await interaction.editReply({
    reported: m.conf_report_sent,
    already_reported: m.conf_report_already,
    not_found: m.conf_err_not_found,
    unavailable: m.conf_report_unavailable,
  }[outcome]({}, { locale }));
}

export async function handleConfessionModal(interaction: ModalSubmitInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (await refuseIfUnavailable(interaction, locale) || !interaction.inCachedGuild()) return;

  const [, form, first, second] = interaction.customId.split(':');
  if (form === 'form') return submitForm(interaction, first === NOTIFIED, locale);
  if (form === 'replyform' && first) return submitReplyForm(interaction, first, second === NOTIFIED, locale);
  const target = parseTarget(first, second);
  if (form === 'revealform' && target) return submitReveal(interaction, target, locale);
  if (form === 'reportform' && target) return submitReport(interaction, target, locale);
}
