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
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type MessageCreateOptions,
  type ModalSubmitInteraction,
} from 'discord.js';
import { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import {
  BIRTHDAY_MODULE,
  BIRTHDAY_WISH_BUTTON_ID,
  InvalidBirthdayError,
  formatBirthday,
  getBirthday,
  setBirthday,
  wishButtonLabel,
} from './birthdayService.js';

export const BIRTHDAY_PANEL_BUTTON_ID = 'bday:panel';
export const BIRTHDAY_MODAL_ID = 'bday:modal';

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

/** Bouton « Souhaiter un bon anniversaire » : un vœu par personne et par annonce. */
export async function handleBirthdayWishButton(interaction: ButtonInteraction): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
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
  const count = await prisma.birthdayWish.count({ where: { messageId: announcement.messageId } });
  // Le bouton parle la langue de l'annonce, pas celle de qui clique.
  const guildLocale = await resolveGuildLocale(announcement.guildId);
  await interaction.update({
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(BIRTHDAY_WISH_BUTTON_ID).setStyle(ButtonStyle.Primary).setLabel(wishButtonLabel(count, guildLocale)),
      ),
    ],
  });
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

  // Oui proposé par défaut à une première inscription ; un membre qui revient retrouve son choix.
  const visible = current?.showInCalendar ?? true;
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
  const day = Number.parseInt(fields.getTextInputValue(DAY_FIELD).trim(), 10);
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
