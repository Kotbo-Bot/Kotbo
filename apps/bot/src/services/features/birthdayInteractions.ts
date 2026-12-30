/**
 * Anniversaires côté Discord, hors commande : bouton de vœux sous l'annonce,
 * message permanent d'inscription et son formulaire.
 *
 * Le formulaire n'enregistre que la date de la personne qui le remplit, comme
 * la commande : aucune voie ne permet d'écrire celle d'un autre membre.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  type ButtonInteraction,
  type Message,
  type MessageCreateOptions,
  type ModalSubmitInteraction,
} from 'discord.js';
import { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import { logger } from '../../utils/logger.js';
import { getOrCreateEconomyConfig, transferCoins } from './economyService.js';
import {
  BIRTHDAY_GIFT_BUTTON_ID,
  BIRTHDAY_MODULE,
  BIRTHDAY_WISH_BUTTON_ID,
  InvalidBirthdayError,
  announcementButtons,
  formatBirthday,
  getBirthday,
  isEconomyOn,
  setBirthday,
} from './birthdayService.js';

export const BIRTHDAY_PANEL_BUTTON_ID = 'bday:panel';
export const BIRTHDAY_MODAL_ID = 'bday:modal';
/** Suivi de l'identifiant de l'annonce, que la fenêtre ne porte pas toujours. */
export const BIRTHDAY_GIFT_MODAL_PREFIX = 'bday:giftform:';

const RECIPIENT_FIELD = 'recipient';
const RECIPIENT_USER_FIELD = 'recipient_user';
const AMOUNT_FIELD = 'amount';

/** Choix au plus dans un menu Discord. */
const MENU_OPTIONS_MAX = 25;

const DAY_FIELD = 'day';
const MONTH_FIELD = 'month';
const CALENDAR_FIELD = 'calendar';

/** Message permanent : s'inscrire d'un clic, sans connaître la commande. */
export function birthdayPanelMessage(locale: BotLocale, text: string | null = null): MessageCreateOptions {
  return {
    content: text?.trim() || m.bday_panel_text({}, { locale }),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(BIRTHDAY_PANEL_BUTTON_ID).setStyle(ButtonStyle.Primary).setLabel(m.bday_panel_button({}, { locale })),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

async function refuseIfDisabled(interaction: ButtonInteraction | ModalSubmitInteraction, locale: BotLocale): Promise<boolean> {
  if (interaction.guildId && (await isModuleEnabled(interaction.guildId, BIRTHDAY_MODULE))) return false;
  await interaction.reply({ content: m.bday_module_off({}, { locale }), flags: [MessageFlags.Ephemeral] });
  return true;
}

/**
 * L'annonce avec les compteurs de ses boutons à jour, dans la langue du serveur.
 * Une annonce avec embed ou image est en Components V2 : son texte est un
 * composant, que Discord effacerait s'il n'était pas renvoyé avec les boutons.
 * Seuls les boutons déjà présents sont gardés : un réglage changé depuis
 * l'annonce ne les ajoute ni ne les retire.
 */
async function countedComponents(message: Message, guildId: string) {
  const has = (customId: string) => message.components.some((row) =>
    row.type === ComponentType.ActionRow && row.components.some((component) => 'customId' in component && component.customId === customId));
  const [wishes, gifts, locale] = await Promise.all([
    has(BIRTHDAY_WISH_BUTTON_ID) ? prisma.birthdayWish.count({ where: { messageId: message.id } }) : null,
    has(BIRTHDAY_GIFT_BUTTON_ID) ? prisma.birthdayGift.count({ where: { messageId: message.id } }) : null,
    resolveGuildLocale(guildId),
  ]);
  return [
    ...message.components.filter((component) => component.type !== ComponentType.ActionRow),
    ...announcementButtons({ wishes, gifts, locale }),
  ];
}

/** Bouton « Souhaiter un bon anniversaire » : un vœu par personne et par annonce. */
export async function handleBirthdayWishButton(interaction: ButtonInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (await refuseIfDisabled(interaction, locale)) return;
  const ephemeral = (content: string) => interaction.reply({ content, flags: [MessageFlags.Ephemeral] });

  const announcement = await prisma.birthdayAnnouncement.findUnique({ where: { messageId: interaction.message.id } });
  if (!announcement) {
    await ephemeral(m.bday_wish_closed({}, { locale }));
    return;
  }
  if (announcement.userIds.includes(interaction.user.id)) {
    await ephemeral(m.bday_wish_self({}, { locale }));
    return;
  }

  try {
    await prisma.birthdayWish.create({ data: { messageId: announcement.messageId, wisherId: interaction.user.id } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      await ephemeral(m.bday_wish_already({}, { locale }));
      return;
    }
    throw error;
  }

  // Le compteur se lit sur le bouton : le membre fêté voit combien l'ont souhaité.
  await interaction.update({ components: await countedComponents(interaction.message, announcement.guildId) });
}

/** Les membres fêtés par cette annonce à qui `giverId` peut offrir, ou la raison du refus. */
async function giftRecipients(guildId: string, messageId: string, giverId: string, locale: BotLocale): Promise<{ recipients: string[] } | { refusal: string }> {
  const announcement = await prisma.birthdayAnnouncement.findUnique({ where: { messageId } });
  if (!announcement || announcement.guildId !== guildId) return { refusal: m.bday_gift_closed({}, { locale }) };
  const config = await prisma.birthdayConfig.findUnique({ where: { guildId }, select: { memberGifts: true } });
  if (!config?.memberGifts || !(await isEconomyOn(guildId))) return { refusal: m.bday_gift_off({}, { locale }) };
  const recipients = announcement.userIds.filter((userId) => userId !== giverId);
  return recipients.length > 0 ? { recipients } : { refusal: m.bday_gift_self({}, { locale }) };
}

/** Bouton « Offrir un cadeau » : demande le montant, et à qui quand plusieurs sont fêtés. */
export async function handleBirthdayGiftButton(interaction: ButtonInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.guildId || (await refuseIfDisabled(interaction, locale))) return;

  const found = await giftRecipients(interaction.guildId, interaction.message.id, interaction.user.id, locale);
  if ('refusal' in found) {
    await interaction.reply({ content: found.refusal, flags: [MessageFlags.Ephemeral] });
    return;
  }

  const o = { locale };
  const modal = new ModalBuilder()
    .setCustomId(`${BIRTHDAY_GIFT_MODAL_PREFIX}${interaction.message.id}`)
    .setTitle(m.bday_gift_button({}, o));

  const label = new LabelBuilder().setLabel(m.bday_gift_recipient({}, o));
  if (found.recipients.length > MENU_OPTIONS_MAX) {
    // Trop de membres fêtés pour un menu : sélecteur de membre, choix revérifié à l'envoi.
    modal.addLabelComponents(label.setUserSelectMenuComponent(
      new UserSelectMenuBuilder().setCustomId(RECIPIENT_USER_FIELD).setRequired(true).setMinValues(1).setMaxValues(1),
    ));
  } else if (found.recipients.length > 1) {
    const options = found.recipients.map((userId) => ({
      label: (interaction.guild?.members.cache.get(userId)?.displayName ?? userId).slice(0, 100),
      value: userId,
    }));
    modal.addLabelComponents(label.setStringSelectMenuComponent(
      new StringSelectMenuBuilder().setCustomId(RECIPIENT_FIELD).setRequired(true).setMinValues(1).setMaxValues(1).addOptions(options),
    ));
  }

  modal.addLabelComponents(new LabelBuilder().setLabel(m.bday_gift_amount({}, o)).setTextInputComponent(
    new TextInputBuilder().setCustomId(AMOUNT_FIELD).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(9),
  ));
  await interaction.showModal(modal);
}

/** Envoi du cadeau : les pièces passent du solde de la personne qui offre à celui de la personne fêtée. */
export async function handleBirthdayGiftSubmit(interaction: ModalSubmitInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.guildId || (await refuseIfDisabled(interaction, locale))) return;
  const ephemeral = (content: string) => interaction.reply({ content, flags: [MessageFlags.Ephemeral] });

  const messageId = interaction.customId.slice(BIRTHDAY_GIFT_MODAL_PREFIX.length);
  const found = await giftRecipients(interaction.guildId, messageId, interaction.user.id, locale);
  if ('refusal' in found) {
    await ephemeral(found.refusal);
    return;
  }

  // Le menu n'existe que s'il y avait un choix ; sa valeur est revérifiée contre l'annonce.
  const { fields } = interaction;
  const chosen = fields.fields.has(RECIPIENT_FIELD)
    ? fields.getStringSelectValues(RECIPIENT_FIELD)[0]
    : fields.fields.has(RECIPIENT_USER_FIELD)
      ? fields.getSelectedUsers(RECIPIENT_USER_FIELD)?.first()?.id
      : found.recipients[0];
  const raw = interaction.fields.getTextInputValue(AMOUNT_FIELD).trim();
  const amount = /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
  if (!chosen || !found.recipients.includes(chosen) || amount <= 0) {
    await ephemeral(m.bday_gift_invalid({}, { locale }));
    return;
  }

  try {
    await transferCoins(interaction.guildId, interaction.user.id, chosen, amount);
  } catch (error) {
    if (error instanceof LocalizedError) {
      await ephemeral(error.translate(locale));
      return;
    }
    throw error;
  }

  const guildId = interaction.guildId;
  await prisma.birthdayGift.create({ data: { messageId, giverId: interaction.user.id, recipientId: chosen, amount } })
    .catch((error) => logger.warn('Birthdays', `Cadeau non compté sur l'annonce ${messageId} :`, error));

  // Confirmation pour la seule personne qui offre : un message public par don
  // remplirait le salon le jour d'un anniversaire populaire.
  const [economy, guildLocale] = await Promise.all([getOrCreateEconomyConfig(guildId), resolveGuildLocale(guildId)]);
  await ephemeral(m.bday_gift_sent({ user: `<@${chosen}>`, amount, currency: economy.currencyEmoji }, { locale }));

  // Le nombre de cadeaux se lit sur le bouton, comme celui des vœux.
  const { message } = interaction;
  if (message) {
    await message.edit({ components: await countedComponents(message, guildId) })
      .catch((error) => logger.warn('Birthdays', `Compteur de cadeaux non mis à jour sur ${messageId} :`, error));
  }

  // La personne fêtée l'apprend en privé ; des messages privés fermés n'empêchent rien.
  // Le nom porté sur ce serveur, celui que la personne fêtée y connaît.
  const { member } = interaction;
  const giverName = member && 'displayName' in member ? member.displayName : member?.nick ?? interaction.user.displayName;
  const recipient = await interaction.guild?.members.fetch(chosen).catch(() => null);
  await recipient?.send({
    content: m.bday_gift_received({ giver: giverName, amount, currency: economy.currencyEmoji, server: recipient.guild.name }, { locale: guildLocale }),
    allowedMentions: { parse: [] },
  }).catch(() => undefined);
}

/** Bouton du message permanent : ouvre le formulaire, prérempli si une date existe. */
export async function handleBirthdayPanelButton(interaction: ButtonInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.guildId || (await refuseIfDisabled(interaction, locale))) return;

  const current = await getBirthday(interaction.guildId, interaction.user.id);
  const o = { locale };

  const day = new TextInputBuilder()
    .setCustomId(DAY_FIELD)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(m.bday_modal_day_placeholder({}, o))
    .setRequired(true)
    .setMinLength(1)
    .setMaxLength(2);
  if (current) day.setValue(String(current.day));

  const monthFormat = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  const month = new StringSelectMenuBuilder()
    .setCustomId(MONTH_FIELD)
    .setRequired(true)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(Array.from({ length: 12 }, (_, index) => ({
      label: monthFormat.format(new Date(Date.UTC(2000, index, 1))),
      value: String(index + 1),
      default: current?.month === index + 1,
    })));

  // Non par défaut, comme la commande : l'accord se donne, il ne se présume pas.
  const visible = current?.showInCalendar ?? false;
  const calendar = new StringSelectMenuBuilder()
    .setCustomId(CALENDAR_FIELD)
    .setRequired(true)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      { label: m.bday_modal_calendar_no({}, o), value: 'no', default: !visible },
      { label: m.bday_modal_calendar_yes({}, o), value: 'yes', default: visible },
    );

  const modal = new ModalBuilder().setCustomId(BIRTHDAY_MODAL_ID).setTitle(m.bday_modal_title({}, o));
  modal.addLabelComponents(
    new LabelBuilder().setLabel(m.bday_modal_day_label({}, o)).setTextInputComponent(day),
    new LabelBuilder().setLabel(m.bday_modal_month_label({}, o)).setStringSelectMenuComponent(month),
    new LabelBuilder().setLabel(m.bday_modal_calendar_label({}, o)).setStringSelectMenuComponent(calendar),
  );
  await interaction.showModal(modal);
}

/** Envoi du formulaire : la date de la personne qui l'a rempli, et son accord pour le calendrier. */
export async function handleBirthdayModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  if (!interaction.guildId || (await refuseIfDisabled(interaction, locale))) return;

  const { fields } = interaction;
  // Le jour s'écrit en chiffres seuls : `parseInt` lirait « 3a » comme le 3.
  const rawDay = fields.getTextInputValue(DAY_FIELD).trim();
  const day = /^\d{1,2}$/.test(rawDay) ? Number(rawDay) : Number.NaN;
  const month = Number.parseInt(fields.getStringSelectValues(MONTH_FIELD)[0] ?? '', 10);
  const showInCalendar = fields.getStringSelectValues(CALENDAR_FIELD)[0] === 'yes';

  try {
    await setBirthday(interaction.guildId, interaction.user.id, { day, month }, showInCalendar);
  } catch (error) {
    if (error instanceof InvalidBirthdayError) {
      await interaction.reply({ content: m.bday_invalid_date({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    throw error;
  }

  const saved = m.bday_set_success({ date: formatBirthday({ day, month }, locale) }, { locale });
  const consent = showInCalendar ? m.bday_calendar_on({}, { locale }) : m.bday_calendar_off({}, { locale });
  await interaction.reply({ content: `${saved}\n${consent}`, flags: [MessageFlags.Ephemeral] });
}
