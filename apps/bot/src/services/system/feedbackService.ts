import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle, type ButtonInteraction, type Client, type Message, type ModalSubmitInteraction } from 'discord.js';
import * as m from '../../lib/paraglide/messages.js';
import { recordAdminAudit } from './adminAuditService.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';

// Retours envoyés depuis le dashboard : statuts, droits d'accès et MP.

export const FEEDBACK_BUTTON_PREFIX = 'feedback:';

export const FEEDBACK_STATUSES = ['NEW', 'ACKNOWLEDGED', 'PLANNED', 'DONE', 'DECLINED'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_TYPES = ['retour', 'bloquage', 'suggestion', 'autre'] as const;

export const FEEDBACK_MESSAGE_MAX = 2000;

export const FEEDBACK_MAX_FILES = 3;
// 10 Mo au total : la limite d'envoi d'un bot en MP.
export const FEEDBACK_MAX_FILES_BYTES = 10 * 1024 * 1024;
const FEEDBACK_FILE_NAME = /\.(png|jpe?g|gif|webp|mp4|webm|txt|log|json|csv|pdf|html?)$/i;

export type FeedbackFile = { fileName: string; sizeBytes: number; data: Uint8Array<ArrayBuffer> };

/** Pièces jointes d'un retour, ou `null` si leur nombre, leur poids ou un format est refusé. */
export async function readFeedbackFiles(value: unknown): Promise<FeedbackFile[] | null> {
  const files = [value ?? []].flat();
  if (files.length > FEEDBACK_MAX_FILES || !files.every((file): file is File => file instanceof File)) return null;
  if (files.reduce((total, file) => total + file.size, 0) > FEEDBACK_MAX_FILES_BYTES) return null;
  const read = await Promise.all(
    files.map(async (file) => ({
      fileName: file.name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-120),
      sizeBytes: file.size,
      data: new Uint8Array(await file.arrayBuffer()),
    })),
  );
  return read.every((file) => FEEDBACK_FILE_NAME.test(file.fileName)) ? read : null;
}

function statusLabel(status: FeedbackStatus, locale: BotLocale): string {
  const opt = { locale };
  switch (status) {
    case 'NEW': return m.x10_feedback_status_new({}, opt);
    case 'ACKNOWLEDGED': return m.x10_feedback_status_acknowledged({}, opt);
    case 'PLANNED': return m.x10_feedback_status_planned({}, opt);
    case 'DONE': return m.x10_feedback_status_done({}, opt);
    case 'DECLINED': return m.x10_feedback_status_declined({}, opt);
  }
}

const STATUS_COLORS: Record<FeedbackStatus, number> = {
  NEW: 0x3b82f6,
  ACKNOWLEDGED: 0x8b5cf6,
  PLANNED: 0xf59e0b,
  DONE: 0x10b981,
  DECLINED: 0x6b7280,
};

export function isFeedbackStatus(value: unknown): value is FeedbackStatus {
  return typeof value === 'string' && (FEEDBACK_STATUSES as readonly string[]).includes(value);
}

/** Texte d'un message de conversation : rogné, ou `null` s'il est vide ou n'est pas du texte. */
export function cleanFeedbackText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, FEEDBACK_MESSAGE_MAX);
  return text === '' ? null : text;
}

/** Seuls l'auteur du retour et les admins globaux peuvent le lire ou y répondre. */
export function canAccessFeedback(feedback: { userId: string }, userId: string, isAdmin: boolean): boolean {
  return isAdmin || feedback.userId === userId;
}

/** Admins globaux (propriétaire + table GlobalAdmin), sans doublon. */
export async function listGlobalAdminIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  const owner = process.env.DISCORD_CLIENT_OWNER_ID;
  if (owner) ids.add(owner);
  const rows = await prisma.globalAdmin.findMany({ select: { userId: true } });
  for (const row of rows) ids.add(row.userId);
  return ids;
}

/** MP au mieux : un MP fermé ne doit jamais faire échouer l'action du staff. */
async function sendDm(client: Client, userId: string, embed: EmbedBuilder): Promise<boolean> {
  try {
    const user = await client.users.fetch(userId);
    await user.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return true;
  } catch (err) {
    logger.warn('Feedback', `MP impossible à ${userId} : ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

/** Prévient l'auteur d'un changement de statut et/ou d'une réponse du staff. */
export function notifyFeedbackAuthor(
  client: Client,
  feedback: { id: string; userId: string; message: string },
  update: { status?: FeedbackStatus; reply?: string },
  locale: BotLocale = 'fr',
): Promise<boolean> {
  const opt = { locale };
  const embed = new EmbedBuilder()
    .setTitle(update.status ? m.x10_feedback_dm_title_status({ status: statusLabel(update.status, locale) }, opt) : m.x10_feedback_dm_title_reply({}, opt))
    .setColor(update.status ? STATUS_COLORS[update.status] : 0x3b82f6)
    .setDescription(update.reply ?? m.x10_feedback_dm_status_changed({}, opt))
    .addFields({ name: m.x10_feedback_dm_field_feedback({}, opt), value: feedback.message.slice(0, 300) })
    .setFooter({ text: m.x10_feedback_dm_footer({}, opt) });
  return sendDm(client, feedback.userId, embed);
}

/** Prévient les admins qu'un auteur a répondu sur son retour. */
export async function notifyFeedbackAdmins(
  client: Client,
  feedback: { id: string },
  author: string,
  reply: string,
  locale: BotLocale = 'fr',
): Promise<void> {
  const opt = { locale };
  const embed = new EmbedBuilder()
    .setTitle(m.x10_feedback_admin_title({}, opt))
    .setColor(0x3b82f6)
    .setDescription(reply)
    .addFields({ name: m.x10_feedback_admin_field_author({}, opt), value: author.slice(0, 100) })
    .setFooter({ text: m.x10_feedback_admin_footer({ id: feedback.id }, opt) });
  for (const adminId of await listGlobalAdminIds()) await sendDm(client, adminId, embed);
}

/** Boutons de suivi sous le MP des admins. Le MP est en français, comme son contenu. */
export function feedbackButtons(feedbackId: string, status: string = 'NEW', by = ''): ActionRowBuilder<ButtonBuilder> {
  const locale = { locale: 'fr' as const };
  const button = (action: 'claim' | 'done', label: string, style: ButtonStyle, disabled = false) =>
    new ButtonBuilder()
      .setCustomId(`${FEEDBACK_BUTTON_PREFIX}${action}:${feedbackId}`)
      .setLabel(label.slice(0, 80))
      .setStyle(style)
      .setDisabled(disabled);
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (status === 'DONE') return row.addComponents(button('done', m.feedback_btn_done_by({ name: by }, locale), ButtonStyle.Success, true));
  return row.addComponents(
    status === 'ACKNOWLEDGED'
      ? button('claim', m.feedback_btn_claimed_by({ name: by }, locale), ButtonStyle.Secondary, true)
      : button('claim', m.feedback_btn_claim({}, locale), ButtonStyle.Primary),
    button('done', m.feedback_btn_done({}, locale), ButtonStyle.Success),
  );
}

/** Les composants d'un MP, avec la rangée de suivi de ce retour remplacée. `null` si ce MP n'en a pas. */
function withFeedbackRow(message: Message, feedbackId: string, row: ActionRowBuilder<ButtonBuilder>) {
  let found = false;
  const components = message.components.map((component) => {
    const children = 'components' in component ? component.components : [];
    const isRow = children.some((child) => 'customId' in child && child.customId?.startsWith(FEEDBACK_BUTTON_PREFIX) && child.customId.endsWith(`:${feedbackId}`));
    if (isRow) found = true;
    return isRow ? row : component;
  });
  return found ? components : null;
}

/** « Je m'en occupe » / « Fait » : change le statut et le montre sur le MP de chaque admin. */
export async function handleFeedbackButton(interaction: ButtonInteraction): Promise<void> {
  const [, action, feedbackId] = interaction.customId.split(':');
  const locale = { locale: interaction.locale.startsWith('fr') ? 'fr' as const : 'en' as const };
  const ephemeral = (content: string) => ({ content, flags: [MessageFlags.Ephemeral] as const });

  const adminIds = await listGlobalAdminIds();
  if (!adminIds.has(interaction.user.id)) {
    await interaction.reply(ephemeral(m.feedback_btn_admin_only({}, locale)));
    return;
  }
  await interaction.deferUpdate();

  const status: FeedbackStatus = action === 'done' ? 'DONE' : 'ACKNOWLEDGED';
  // Condition sur le statut : deux clics simultanés ne prennent pas le retour deux fois.
  const { count } = await prisma.feedback.updateMany({
    where: { id: feedbackId, status: { in: status === 'DONE' ? ['NEW', 'ACKNOWLEDGED', 'PLANNED'] : ['NEW', 'PLANNED'] } },
    data: { status },
  });
  if (count === 0) {
    await interaction.followUp(ephemeral(m.feedback_btn_taken({}, locale)));
    return;
  }

  const row = feedbackButtons(feedbackId!, status, interaction.user.displayName);
  const clicked = withFeedbackRow(interaction.message, feedbackId!, row);
  if (clicked) await interaction.editReply({ components: clicked });

  for (const adminId of adminIds) {
    if (adminId === interaction.user.id) continue;
    try {
      const dm = await (await interaction.client.users.fetch(adminId)).createDM();
      // shortcut: cherche dans les 100 derniers MP ; stocker les ids de message si ça ne suffit plus.
      const messages = await dm.messages.fetch({ limit: 100 });
      for (const message of messages.values()) {
        const components = withFeedbackRow(message, feedbackId!, row);
        if (components) await message.edit({ components });
      }
    } catch (err) {
      logger.warn('Feedback', `MP de ${adminId} non mis à jour : ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  void recordAdminAudit({
    actorId: interaction.user.id,
    actorName: interaction.user.username,
    action: 'feedback.status',
    targetType: 'feedback',
    targetId: feedbackId!,
    summary: `Retour passé à ${status} depuis Discord`,
  });
}

// ── Formulaire des MP de départ : bot retiré, ou Plus résilié sur Discord ─────────────

export const GOODBYE_PREFIX = 'goodbye:';

export function goodbyeButton(guildId: string, locale: BotLocale, reason?: 'discord'): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(`${GOODBYE_PREFIX}open:${guildId}${reason ? `:${reason}` : ''}`)
    .setLabel(m.y3_goodbye_btn_contact({}, { locale }))
    .setStyle(ButtonStyle.Primary);
}

/** MP à l'acheteur, à défaut au propriétaire. Au mieux : un MP fermé ne bloque pas la synchronisation. */
export async function sendDiscordCancellationDm(client: Client, guildId: string, buyerId: string | null): Promise<void> {
  try {
    const guild = await client.guilds.fetch(guildId);
    const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
    const user = await client.users.fetch(buyerId ?? guild.ownerId);
    await user.send({
      embeds: [new EmbedBuilder()
        .setTitle(m.bill_cancel_dm_title({}, { locale }))
        .setColor(0x3b82f6)
        .setDescription(m.bill_cancel_dm_desc({ guild: guild.name }, { locale }))],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(goodbyeButton(guildId, locale, 'discord'))],
    });
  } catch (err) {
    logger.warn('Feedback', `MP de résiliation non envoyé pour ${guildId} : ${err instanceof Error ? err.message : String(err)}`);
  }
}

// En MP, la langue du client Discord est celle de la personne.
const clientLocale = (interaction: { locale: string }): { locale: BotLocale } => ({ locale: interaction.locale.startsWith('fr') ? 'fr' : 'en' });

export async function openGoodbyeForm(interaction: ButtonInteraction): Promise<void> {
  const opt = clientLocale(interaction);
  const [, , guildId, reason] = interaction.customId.split(':');
  const input = new TextInputBuilder()
    .setCustomId('message')
    .setLabel(m.y3_goodbye_form_label({}, opt))
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(FEEDBACK_MESSAGE_MAX)
    .setRequired(true);
  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(`${GOODBYE_PREFIX}form:${guildId}${reason ? `:${reason}` : ''}`)
      .setTitle(m.y3_goodbye_form_title({}, opt))
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input)),
  );
}

/** Enregistre la réponse comme un retour du dashboard : même console, mêmes boutons de suivi. */
export async function submitGoodbyeForm(interaction: ModalSubmitInteraction): Promise<void> {
  const opt = clientLocale(interaction);
  const [, , guildId, reason] = interaction.customId.split(':') as [string, string, string, string?];
  const cancelled = reason === 'discord';
  const message = cleanFeedbackText(interaction.fields.getTextInputValue('message'));
  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  if (!message) {
    await interaction.editReply(m.y3_goodbye_form_failed({}, opt));
    return;
  }
  const { user } = interaction;
  try {
    const recent = await prisma.feedback.count({ where: { userId: user.id, createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } } });
    if (recent >= 5) {
      await interaction.editReply(m.y3_goodbye_form_limit({}, opt));
      return;
    }
    const saved = await prisma.feedback.create({
      data: { userId: user.id, username: user.username.slice(0, 100), type: 'retour', message, url: cancelled ? 'MP de résiliation Discord' : 'MP de départ du bot', guildId },
      select: { id: true },
    });
    const embed = new EmbedBuilder()
      .setTitle(cancelled ? '👋 Retour après une résiliation Discord' : '👋 Retour après un retrait du bot')
      .setColor(0x3b82f6)
      .setDescription(message)
      .addFields(
        { name: '👤 Utilisateur', value: `<@${user.id}> (${user.username} - ID: ${user.id})` },
        { name: cancelled ? '🏰 Serveur' : '🏰 Serveur quitté', value: `\`${guildId}\`` },
      )
      .setFooter({ text: `Retour ${saved.id}` })
      .setTimestamp();
    for (const adminId of await listGlobalAdminIds()) {
      try {
        const admin = await interaction.client.users.fetch(adminId);
        await admin.send({ embeds: [embed], components: [feedbackButtons(saved.id)], allowedMentions: { parse: [] } });
      } catch (err) {
        logger.warn('Feedback', `MP impossible à ${adminId} : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    await interaction.editReply(m.y3_goodbye_form_sent({}, opt));
  } catch (err) {
    logger.error('Feedback', `Retour de départ non enregistré : ${err instanceof Error ? err.message : String(err)}`);
    await interaction.editReply(m.y3_goodbye_form_failed({}, opt));
  }
}
