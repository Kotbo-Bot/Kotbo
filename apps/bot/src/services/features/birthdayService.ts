/**
 * Anniversaires des membres : enregistrement par le membre lui-même, oubli à
 * son départ, fête du jour, rappel du staff et calendrier du mois.
 *
 * Personne d'autre que le membre ne peut saisir sa date : ce service ne prend
 * jamais d'autre identifiant que celui de la personne qui agit.
 */

import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  DiscordAPIError,
  EmbedBuilder,
  RESTJSONErrorCodes,
  type Client,
  type Guild,
  type GuildMember,
  type MessageCreateOptions,
} from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import type { BirthdayConfig, Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildTimezone } from '../../utils/timezone.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import { resolvePlaceholders } from '../../utils/placeholders.js';
import { truncate } from '../../utils/embeds.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { grantAutomaticRole } from './workflow/temporaryRoles.js';
import { adminSpawnItem, creditBalance, getOrCreateEconomyConfig, getOrCreateRpgProfile } from './economyService.js';
import { addXp } from '../progression/levelingService.js';
import { BIRTHDAY_UPCOMING_DAYS, DEFAULT_BIRTHDAY_SETTINGS, type BirthdaySettings } from '@kotbo/shared';
import {
  addDays,
  daysUntilBirthday,
  isValidBirthday,
  localDateIn,
  localHourIn,
  monthsToScan,
  storedDatesCelebratedOn,
  type BirthdayDate,
  type CalendarDate,
} from './birthdayCalendar.js';
import { isAnnounceDue, joinMentions, pickMessage, signupsByMonth } from './birthdayAnnouncement.js';
import { celebratedByDay } from './birthdayCalendarGrid.js';
import { renderBirthdayCalendar } from './birthdayCalendarImage.js';
import { getMemberIdentities } from '../moderation/memberIdentityService.js';
import { isAutoGrantableRole } from '../../utils/adminLockPermissions.js';

export const BIRTHDAY_MODULE = 'birthdays';

/** Durée pendant laquelle le rôle d'anniversaire est porté. */
const BIRTHDAY_ROLE_HOURS = 24;

/** Bouton de vœux sous l'annonce : le message porte l'identifiant, pas le bouton. */
export const BIRTHDAY_WISH_BUTTON_ID = 'bday:wish';

/** Bouton « Offrir un cadeau », à côté des vœux. */
export const BIRTHDAY_GIFT_BUTTON_ID = 'bday:gift';

/** Une annonce accepte des vœux pendant une semaine, puis on l'oublie. */
const WISH_WINDOW_MS = 7 * 86_400_000;

/** Mentions par message : au-delà, le texte dépasserait la limite de Discord. */
const MEMBERS_PER_ANNOUNCEMENT = 40;

/** Caractères d'un message simple, et de tous les textes d'un message Components V2 (forme que prend un embed). */
const PLAIN_TEXT_MAX = 2000;
const EMBED_TEXT_MAX = 4000;

/** Identifiants acceptés par Discord dans une demande de membres. */
const MEMBER_FETCH_BATCH = 100;

/** Mois de la courbe des inscriptions. */
const SIGNUP_MONTHS = 6;

export class InvalidBirthdayError extends Error {
  constructor() {
    super('Date d\'anniversaire invalide');
  }
}

const dateKey = (date: CalendarDate) => `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;

/** Nom du fichier joint au message du calendrier, cité par l'embed. */
const CALENDAR_FILE = 'anniversaires.png';

export async function getBirthday(guildId: string, userId: string): Promise<(BirthdayDate & { showInCalendar: boolean }) | null> {
  return prisma.memberBirthday.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { day: true, month: true, showInCalendar: true },
  });
}

/** Le calendrier sera réécrit au prochain balayage. */
async function markCalendarStale(guildId: string): Promise<void> {
  await prisma.birthdayConfig.updateMany({
    where: { guildId, calendarChannelId: { not: null } },
    data: { calendarKey: null },
  });
}

/**
 * Un membre déjà fêté cette année ne l'est pas une seconde fois en déplaçant,
 * ou en effaçant puis ressaisissant sa date : la trace annuelle fait foi.
 * `showInCalendar` absent garde l'accord déjà donné. Renvoie l'accord en vigueur.
 */
export async function setBirthday(
  guildId: string,
  userId: string,
  date: BirthdayDate,
  showInCalendar?: boolean,
): Promise<{ showInCalendar: boolean }> {
  if (!isValidBirthday(date.day, date.month)) throw new InvalidBirthdayError();
  const consent = showInCalendar === undefined ? {} : { showInCalendar };
  const saved = await prisma.memberBirthday.upsert({
    where: { guildId_userId: { guildId, userId } },
    create: { guildId, userId, day: date.day, month: date.month, ...consent },
    update: { day: date.day, month: date.month, ...consent },
    select: { showInCalendar: true },
  });
  await markCalendarStale(guildId);
  return saved;
}

/** Efface la date du membre. Renvoie faux s'il n'en avait pas. */
export async function removeBirthday(guildId: string, userId: string): Promise<boolean> {
  const { count } = await prisma.memberBirthday.deleteMany({ where: { guildId, userId } });
  if (count > 0) await markCalendarStale(guildId);
  return count > 0;
}

/**
 * Le membre est-il encore sur un autre serveur du réseau ? Sa date y est
 * partagée. Dans le doute (bot absent, Discord injoignable), oui : garder une
 * date à tort se rattrape, l'effacer non.
 */
async function isElsewhereInNetwork(client: Client, guildId: string, userId: string): Promise<boolean> {
  const others = await prisma.guildNetworkMember.findMany({
    where: { guildId: { not: guildId }, network: { members: { some: { guildId } } } },
    select: { guildId: true },
  });
  for (const other of others) {
    const guild = await client.guilds.fetch({ guild: other.guildId, cache: false }).catch(() => null);
    if (!guild) return true;
    const gone = await guild.members.fetch(userId).then(
      () => false,
      (error: unknown) => error instanceof DiscordAPIError && Number(error.code) === RESTJSONErrorCodes.UnknownMember,
    );
    if (!gone) return true;
  }
  return false;
}

/** Oublie la date d'un membre parti, sauf s'il est encore sur un autre serveur du réseau. */
export async function forgetDepartedMember(client: Client, guildId: string, userId: string): Promise<void> {
  if (!(await isElsewhereInNetwork(client, guildId, userId))) await removeBirthday(guildId, userId);
}

function toSettings(row: BirthdayConfig | null): BirthdaySettings {
  if (!row) return { ...DEFAULT_BIRTHDAY_SETTINGS, extraMessages: [] };
  return {
    channelId: row.channelId,
    roleId: row.roleId,
    message: row.message,
    extraMessages: row.extraMessages,
    groupMessage: row.groupMessage,
    announceHour: row.announceHour,
    embedEnabled: row.embedEnabled,
    embedColor: row.embedColor,
    imageUrl: row.imageUrl,
    wishButton: row.wishButton,
    dmEnabled: row.dmEnabled,
    dmMessage: row.dmMessage,
    reminderChannelId: row.reminderChannelId,
    calendarChannelId: row.calendarChannelId,
    giftCoins: row.giftCoins,
    giftXp: row.giftXp,
    giftXpBoost: row.giftXpBoost,
    giftRoleId: row.giftRoleId,
    giftItemId: row.giftItemId,
    memberGifts: row.memberGifts,
  };
}

export async function getBirthdayConfig(guildId: string): Promise<BirthdaySettings> {
  return toSettings(await prisma.birthdayConfig.findUnique({ where: { guildId } }));
}

/** Changer de salon de calendrier fait réécrire le message dans le nouveau. */
export async function saveBirthdayConfig(guildId: string, patch: Partial<BirthdaySettings>): Promise<BirthdaySettings> {
  const data = 'calendarChannelId' in patch ? { ...patch, calendarKey: null } : patch;
  const row = await prisma.birthdayConfig.upsert({
    where: { guildId },
    create: { guildId, ...data },
    update: data,
  });
  return toSettings(row);
}

/** Message du calendrier en place, pour l'effacer quand le salon change. */
async function forgetCalendarMessage(client: Client, guildId: string): Promise<void> {
  const row = await prisma.birthdayConfig.findUnique({ where: { guildId }, select: { calendarChannelId: true, calendarMessageId: true } });
  if (!row?.calendarChannelId || !row.calendarMessageId) return;
  const channel = await client.channels.fetch(row.calendarChannelId).catch(() => null);
  if (channel?.isTextBased()) await channel.messages.delete(row.calendarMessageId).catch(() => null);
  await prisma.birthdayConfig.update({ where: { guildId }, data: { calendarMessageId: null } });
}

/**
 * Enregistre des réglages venus du dashboard ou du MCP. Le calendrier qui
 * change de salon efface l'ancien message, qui ne serait plus jamais tenu à jour.
 */
export async function updateBirthdayConfig(client: Client, guildId: string, patch: Partial<BirthdaySettings>): Promise<BirthdaySettings> {
  if ('calendarChannelId' in patch && patch.calendarChannelId !== (await getBirthdayConfig(guildId)).calendarChannelId) {
    await forgetCalendarMessage(client, guildId);
  }
  return saveBirthdayConfig(guildId, patch);
}

/** Objets offrables : ceux du serveur et ceux livrés avec le bot. */
const giftItemScope = (guildId: string) => ({ OR: [{ guildId }, { guildId: null }] });

export async function listGiftItems(guildId: string): Promise<Array<{ id: string; name: string; emoji: string }>> {
  return prisma.rpgItem.findMany({ where: giftItemScope(guildId), select: { id: true, name: true, emoji: true }, orderBy: { name: 'asc' }, take: 500 });
}

export async function findGiftItem(guildId: string, itemId: string): Promise<{ id: string } | null> {
  return prisma.rpgItem.findFirst({ where: { id: itemId, ...giftItemScope(guildId) }, select: { id: true } });
}

export type BirthdayPatchRefusal = 'ROLE_MISSING' | 'GIFT_ROLE_REFUSED' | 'ITEM_MISSING' | 'CHANNEL_MISSING';

/** Texte des refus pour le MCP, et repli d'un dashboard qui ne connaîtrait pas le code. */
export const BIRTHDAY_PATCH_REFUSALS: Record<BirthdayPatchRefusal, string> = {
  ROLE_MISSING: 'Ce rôle n\'existe pas sur le serveur',
  GIFT_ROLE_REFUSED: 'Le bot ne peut pas offrir ce rôle',
  ITEM_MISSING: 'Cet objet n\'existe pas sur le serveur',
  CHANNEL_MISSING: 'Ce salon n\'existe pas sur le serveur',
};

/**
 * Ce que désignent les réglages existe sur le serveur, et un rôle offert reste
 * acquis : jamais un rôle que le bot ne donnerait pas de lui-même. Renvoie le
 * motif du refus, `null` si rien ne s'y oppose. Hors du cache de ce shard,
 * seul l'objet offert peut être vérifié.
 */
export async function checkBirthdayPatch(client: Client, guildId: string, patch: Partial<BirthdaySettings>): Promise<BirthdayPatchRefusal | null> {
  const guild = client.guilds.cache.get(guildId);
  if (guild && patch.roleId && !guild.roles.cache.has(patch.roleId)) return 'ROLE_MISSING';
  const giftRole = patch.giftRoleId ? guild?.roles.cache.get(patch.giftRoleId) : undefined;
  if (guild && patch.giftRoleId && (!giftRole || !isAutoGrantableRole(giftRole) || !giftRole.editable)) return 'GIFT_ROLE_REFUSED';
  if (patch.giftItemId && !(await findGiftItem(guildId, patch.giftItemId))) return 'ITEM_MISSING';
  const channels = [patch.channelId, patch.reminderChannelId, patch.calendarChannelId];
  if (guild && channels.some((id) => id && !guild.channels.cache.has(id))) return 'CHANNEL_MISSING';
  return null;
}

export async function countBirthdays(guildId: string): Promise<number> {
  return prisma.memberBirthday.count({ where: { guildId } });
}

export interface BirthdayStats {
  signups: Array<{ month: string; count: number }>;
  /** Membres qui acceptent d'apparaître dans le calendrier. */
  visible: number;
}

export async function getBirthdayStats(guildId: string, now = new Date()): Promise<BirthdayStats> {
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (SIGNUP_MONTHS - 1), 1));
  const [rows, visible] = await Promise.all([
    prisma.memberBirthday.findMany({ where: { guildId, createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.memberBirthday.count({ where: { guildId, showInCalendar: true } }),
  ]);
  return { signups: signupsByMonth(rows.map((row) => row.createdAt), now, SIGNUP_MONTHS), visible };
}

export interface UpcomingBirthday extends BirthdayDate {
  userId: string;
  inDays: number;
}

/**
 * Anniversaires des `days` prochains jours, dans le fuseau du serveur, du plus
 * proche au plus lointain. `onlyVisible` ne garde que les membres qui ont
 * accepté d'être montrés : tout ce qui sort du staff passe par là.
 */
export async function listUpcomingBirthdays(
  guildId: string,
  now = new Date(),
  options: { onlyVisible?: boolean; days?: number } = {},
): Promise<UpcomingBirthday[]> {
  const days = options.days ?? BIRTHDAY_UPCOMING_DAYS;
  const today = localDateIn(now, await resolveGuildTimezone(guildId));
  const rows = await prisma.memberBirthday.findMany({
    where: { guildId, month: { in: monthsToScan(today, days) }, ...(options.onlyVisible ? { showInCalendar: true } : {}) },
    select: { userId: true, day: true, month: true },
  });
  return rows
    .map((row) => ({ ...row, inDays: daysUntilBirthday(row, today) }))
    .filter((row) => row.inDays < days)
    .sort((a, b) => a.inDays - b.inDays);
}

/** Jour et mois écrits en toutes lettres (« 14 juillet », « July 14 »). */
export function formatBirthday(date: BirthdayDate, locale: BotLocale): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, date.month - 1, date.day)));
}

// ─── Annonce ────────────────────────────────────────────────────────────────

/**
 * Boutons sous l'annonce, chacun avec son compteur : les vœux et les cadeaux
 * reçus. `null` : le bouton n'existe pas. Aucun : pas de rangée.
 */
export function announcementButtons(input: { wishes: number | null; gifts: number | null; locale: BotLocale }): ActionRowBuilder<ButtonBuilder>[] {
  const buttons: ButtonBuilder[] = [];
  if (input.wishes !== null) {
    buttons.push(new ButtonBuilder().setCustomId(BIRTHDAY_WISH_BUTTON_ID).setStyle(ButtonStyle.Primary).setLabel(wishButtonLabel(input.wishes, input.locale)));
  }
  if (input.gifts !== null) {
    buttons.push(new ButtonBuilder().setCustomId(BIRTHDAY_GIFT_BUTTON_ID).setStyle(ButtonStyle.Secondary).setLabel(giftButtonLabel(input.gifts, input.locale)));
  }
  return buttons.length > 0 ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [];
}

/** Les pièces ne circulent que si l'économie tourne : module et réglage. */
export async function isEconomyOn(guildId: string): Promise<boolean> {
  return (await isModuleEnabled(guildId, 'economy')) && (await getOrCreateEconomyConfig(guildId)).enabled;
}

export function wishButtonLabel(count: number, locale: BotLocale): string {
  return count > 0 ? m.bday_wish_button_count({ count }, { locale }) : m.bday_wish_button({}, { locale });
}

export function giftButtonLabel(count: number, locale: BotLocale): string {
  return count > 0 ? m.bday_gift_button_count({ count }, { locale }) : m.bday_gift_button({}, { locale });
}

type AnnouncementInput = {
  guild: Guild;
  members: GuildMember[];
  config: BirthdaySettings;
  locale: BotLocale;
  random?: () => number;
};

function announcementText({ guild, members, config, locale, random }: AnnouncementInput): string {
  const mentions = joinMentions(members.map((member) => member.id), locale);
  if (members.length === 1) {
    const template = pickMessage([config.message, ...config.extraMessages], random);
    return template
      ? resolvePlaceholders(template, { guild, member: members[0] })
      : m.bday_announce_default({ user: mentions }, { locale });
  }
  return config.groupMessage?.trim()
    ? resolvePlaceholders(config.groupMessage.replaceAll('{users}', mentions), { guild })
    : m.bday_announce_group({ users: mentions }, { locale });
}

/** Place du texte : avec un embed, les mentions sont répétées au-dessus. */
function announcementTextMax({ members, config, locale }: AnnouncementInput): number {
  return config.embedEnabled ? EMBED_TEXT_MAX - joinMentions(members.map((member) => member.id), locale).length : PLAIN_TEXT_MAX;
}

/**
 * Message d'annonce pour un ou plusieurs membres fêtés le même jour. Sert aussi
 * au message de test du dashboard : `test` retire le bouton de vœux et signale
 * l'essai.
 */
export function buildAnnouncement(input: AnnouncementInput & {
  test?: boolean;
  /** L'économie tourne et le serveur laisse les membres offrir des pièces. */
  giftButton?: boolean;
}): MessageCreateOptions {
  const { members, config, locale } = input;
  const ids = members.map((member) => member.id);
  const mentions = joinMentions(ids, locale);

  const notice = input.test ? `\n-# ${m.bday_test_notice({}, { locale })}` : '';
  const text = truncate(announcementText(input), announcementTextMax(input) - notice.length) + notice;

  const options: MessageCreateOptions = {
    // Seuls les membres fêtés sont notifiés, quoi que contienne le message.
    allowedMentions: { users: ids },
  };

  if (config.embedEnabled) {
    const embed = new EmbedBuilder().setDescription(text);
    if (config.embedColor) embed.setColor(Number.parseInt(config.embedColor.slice(1), 16));
    if (config.imageUrl) embed.setImage(config.imageUrl);
    // La mention dans un embed ne notifie pas : elle reste dans le texte du message.
    options.content = mentions;
    options.embeds = [embed];
  } else {
    options.content = text;
    if (config.imageUrl) options.embeds = [new EmbedBuilder().setImage(config.imageUrl)];
  }

  if (!input.test) {
    const rows = announcementButtons({ wishes: config.wishButton ? 0 : null, gifts: input.giftButton ? 0 : null, locale });
    if (rows.length > 0) options.components = rows;
  }
  return options;
}

/** Ce que le membre reçoit en plus de l'annonce : rôle, cadeaux, message privé, événement. */
async function rewardMember(client: Client, member: GuildMember, config: BirthdaySettings, locale: BotLocale): Promise<void> {
  const { guild: { id: guildId }, id: userId } = member;
  if (config.roleId) {
    await grantAutomaticRole(client, guildId, userId, config.roleId, {
      durationHours: BIRTHDAY_ROLE_HOURS,
      reason: 'Anniversaire',
    }).catch((error) => logger.warn('Birthdays', `Rôle d'anniversaire non donné à ${userId} sur ${guildId} :`, error));
  }

  await giveServerGifts(client, guildId, userId, config)
    .catch((error) => logger.warn('Birthdays', `Cadeaux non versés à ${userId} sur ${guildId} :`, error));

  // Messages privés fermés : rien à faire, c'est le choix du membre.
  if (config.dmEnabled) await member.send(birthdayDm(member, config, locale)).catch(() => undefined);

  kotboEventBus.publish('member:birthday', { guildId, userId, timestamp: Date.now() });
}

/** Message privé du jour J : le texte du serveur, ou celui par défaut dans sa langue. */
function birthdayDm(member: GuildMember, config: Pick<BirthdaySettings, 'dmMessage'>, locale: BotLocale): MessageCreateOptions {
  const template = config.dmMessage?.trim();
  return {
    content: template
      ? resolvePlaceholders(template, { guild: member.guild, member })
      : m.bday_dm_default({ server: member.guild.name }, { locale }),
    allowedMentions: { parse: [] },
  };
}

/** Cadeaux du serveur : versés avec la fête, donc une fois par an au plus. */
async function giveServerGifts(client: Client, guildId: string, userId: string, config: BirthdaySettings): Promise<void> {
  if (config.giftRoleId) {
    await grantAutomaticRole(client, guildId, userId, config.giftRoleId, { reason: "Cadeau d'anniversaire" })
      .catch((error) => logger.warn('Birthdays', `Rôle offert non donné à ${userId} sur ${guildId} :`, error));
  }

  const economy = (config.giftCoins > 0 || config.giftItemId) && (await isEconomyOn(guildId));

  if (economy && config.giftItemId) {
    // Relu au moment de verser : un objet d'un autre serveur n'est jamais donné.
    const item = await findGiftItem(guildId, config.giftItemId);
    if (item) {
      await adminSpawnItem(guildId, userId, item.id, 1)
        .catch((error) => logger.warn('Birthdays', `Objet offert non donné à ${userId} sur ${guildId} :`, error));
    }
  }

  if (economy && config.giftCoins > 0) {
    await getOrCreateRpgProfile(guildId, userId)
      .then((profile) => creditBalance(profile.id, config.giftCoins))
      .catch((error) => logger.warn('Birthdays', `Cadeau en pièces non versé à ${userId} sur ${guildId} :`, error));
  }

  // `addXp` vérifie lui-même que le leveling tourne.
  if (config.giftXp > 0) {
    await addXp(guildId, userId, config.giftXp, client)
      .catch((error) => logger.warn('Birthdays', `Cadeau en XP non versé à ${userId} sur ${guildId} :`, error));
  }

  // Boost personnel de 24 heures, sans annonce : la fête en tient lieu. Sans
  // leveling actif, il ne multiplie simplement rien.
  if (config.giftXpBoost > 0) {
    const startsAt = new Date();
    await import('../progression/xpBoostService.js')
      .then(({ createXpBoost }) => createXpBoost(guildId, {
        multiplier: config.giftXpBoost,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 24 * 3_600_000),
        label: null,
        announceChannelId: null,
        userId,
      }, client.user?.id ?? 'birthday'))
      .catch((error) => logger.warn('Birthdays', `Boost d'XP offert non créé pour ${userId} sur ${guildId} :`, error));
  }
}

/**
 * Poste l'annonce par paquets et retient chaque message pour son bouton de vœux.
 * Renvoie les membres qu'aucun message n'a pu fêter : salon supprimé, droits retirés.
 */
async function announce(guild: Guild, members: GuildMember[], config: BirthdaySettings, locale: BotLocale): Promise<GuildMember[]> {
  if (!config.channelId) return [];
  const channel = await guild.channels.fetch(config.channelId).catch(() => null);
  if (!channel?.isSendable()) {
    logger.warn('Birthdays', `Salon d'annonce ${config.channelId} introuvable ou fermé au bot sur ${guild.id}.`);
    return members;
  }

  const giftButton = config.memberGifts && (await isEconomyOn(guild.id));
  const missed: GuildMember[] = [];

  for (let start = 0, batch: GuildMember[]; start < members.length; start += batch.length) {
    batch = members.slice(start, start + MEMBERS_PER_ANNOUNCEMENT);
    // Un long message du serveur, ou {users} répété, laisse moins de place aux mentions.
    for (let input = { guild, members: batch, config, locale }; batch.length > 1 && announcementText(input).length > announcementTextMax(input); input = { ...input, members: batch }) {
      batch = batch.slice(0, Math.ceil(batch.length / 2));
    }
    const message = await channel.send(buildAnnouncement({ guild, members: batch, config, locale, giftButton })).catch((error: unknown) => {
      logger.warn('Birthdays', `Annonce impossible sur ${guild.id} :`, error);
      return null;
    });
    if (!message) {
      missed.push(...batch);
      continue;
    }
    if (config.wishButton || giftButton) {
      await prisma.birthdayAnnouncement.create({
        data: { messageId: message.id, guildId: guild.id, userIds: batch.map((member) => member.id) },
      }).catch((error) => logger.warn('Birthdays', `Annonce ${message.id} non retenue pour ses boutons :`, error));
    }
  }
  return missed;
}

/**
 * Au premier échec d'une annonce, le salon de rappel du staff l'apprend, sans
 * notifier les membres : le bot la reprend jusqu'à la fin de la journée.
 */
async function warnMissedAnnouncement(guild: Guild, config: BirthdaySettings, missed: GuildMember[], locale: BotLocale): Promise<void> {
  if (missed.length === 0 || !config.reminderChannelId || !config.channelId) return;
  const channel = await guild.channels.fetch(config.reminderChannelId).catch(() => null);
  if (!channel?.isSendable()) return;
  for (const users of mentionBatches(missed.map((member) => member.id), locale)) {
    await channel.send({
      content: m.bday_announce_failed({ users, channel: `<#${config.channelId}>` }, { locale }),
      allowedMentions: { parse: [] },
    });
  }
}

/** Mentions réparties en autant de messages qu'il en faut pour rester sous la limite de Discord. */
function mentionBatches(userIds: string[], locale: BotLocale): string[] {
  const batches: string[] = [];
  for (let start = 0; start < userIds.length; start += MEMBERS_PER_ANNOUNCEMENT) {
    batches.push(joinMentions(userIds.slice(start, start + MEMBERS_PER_ANNOUNCEMENT), locale));
  }
  return batches;
}

/**
 * Dates enregistrées qui peuvent se fêter quelque part à cet instant. Les
 * fuseaux s'étalent de UTC-12 à UTC+14 : la date locale est forcément la veille,
 * le jour ou le lendemain de la date UTC.
 */
function candidateDates(now: Date): BirthdayDate[] {
  const dates: BirthdayDate[] = [];
  for (const offsetDays of [-1, 0, 1]) {
    const day = localDateIn(new Date(now.getTime() + offsetDays * 86_400_000), 'UTC');
    dates.push(...storedDatesCelebratedOn(day));
  }
  return dates;
}

/**
 * Écarte en base les dates déjà fêtées cette année. Autour du 1er janvier, deux
 * années locales coexistent selon les fuseaux : le tri se fait alors serveur par serveur.
 */
function notCelebratedYet(now: Date): Prisma.MemberBirthdayWhereInput {
  const years = new Set([-1, 1].map((offsetDays) => new Date(now.getTime() + offsetDays * 86_400_000).getUTCFullYear()));
  if (years.size > 1) return {};
  const [year] = years;
  // `not` seul écarterait aussi les membres jamais fêtés : SQL compare mal à NULL.
  return { AND: [{ OR: [{ lastCelebratedYear: null }, { lastCelebratedYear: { not: year } }] }] };
}

function isCelebratedOn(date: BirthdayDate, today: CalendarDate): boolean {
  return storedDatesCelebratedOn(today).some((d) => d.day === date.day && d.month === date.month);
}

/** Date et heure du serveur à cet instant. */
async function guildClock(guildId: string, now: Date): Promise<{ today: CalendarDate; hour: number }> {
  const timezone = await resolveGuildTimezone(guildId);
  return { today: localDateIn(now, timezone), hour: localHourIn(now, timezone) };
}

/**
 * Membres encore sur le serveur, demandés par paquets : Discord n'accepte que
 * cent identifiants par demande et répond sans ceux qui sont partis. Une panne
 * passagère lève une erreur au lieu de faire passer tout le monde pour parti.
 */
async function fetchPresentMembers(guild: Guild, userIds: string[]): Promise<Map<string, GuildMember>> {
  const present = new Map<string, GuildMember>();
  for (let start = 0; start < userIds.length; start += MEMBER_FETCH_BATCH) {
    const members = await guild.members.fetch({ user: userIds.slice(start, start + MEMBER_FETCH_BATCH) });
    for (const [userId, member] of members) present.set(userId, member);
  }
  return present;
}

/**
 * Serveur principal de chaque serveur en réseau, principal compris. Un filtre
 * `guildId: { in }` n'est pas redirigé (cf. `networkScope.ts`), or les dates
 * d'un réseau sont toutes rangées sous son principal.
 */
async function primaryGuilds(guildIds: string[]): Promise<Map<string, string>> {
  const links = await prisma.guildNetworkMember.findMany({
    where: { guildId: { in: guildIds } },
    select: {
      guildId: true,
      network: { select: { members: { where: { role: 'PRIMARY' }, select: { guildId: true }, take: 1 } } },
    },
  });
  const primaries = new Map<string, string>();
  for (const { guildId, network } of links) {
    if (network.members[0]) primaries.set(guildId, network.members[0].guildId);
  }
  return primaries;
}

/**
 * Balayage périodique : fête les anniversaires du jour à l'heure choisie, dans
 * le fuseau de chaque serveur, prévient le staff la veille et tient le
 * calendrier à jour. Seuls les serveurs de ce processus sont traités, le rôle
 * ne pouvant être posé que par le client qui voit le serveur.
 */
export async function celebrateBirthdays(client: Client, now = new Date()): Promise<void> {
  const guildIds = [...client.guilds.cache.keys()];
  if (guildIds.length === 0) return;

  const primaries = await primaryGuilds(guildIds);
  const dataGuildIds = [...new Set(guildIds.map((guildId) => primaries.get(guildId) ?? guildId))];
  const rows = await prisma.memberBirthday.findMany({
    where: { guildId: { in: dataGuildIds }, OR: candidateDates(now), ...notCelebratedYet(now) },
    select: { id: true, guildId: true, userId: true, day: true, month: true, lastCelebratedYear: true },
  });

  const rowsByGuild = new Map<string, typeof rows>();
  for (const row of rows) rowsByGuild.set(row.guildId, [...(rowsByGuild.get(row.guildId) ?? []), row]);

  for (const guildId of guildIds) {
    const guildRows = rowsByGuild.get(primaries.get(guildId) ?? guildId);
    if (!guildRows) continue;
    try {
      await celebrateGuild(client, guildId, guildRows, now, primaries.has(guildId));
    } catch (error) {
      logger.error('Birthdays', `Fête des anniversaires impossible sur ${guildId} :`, error);
    }
  }

  await announcePending(client, guildIds, now).catch((error) => logger.error('Birthdays', 'Annonces impossibles :', error));
  await remindStaff(client, guildIds, now).catch((error) => logger.error('Birthdays', 'Rappel du staff impossible :', error));
  await refreshCalendars(client, guildIds, now).catch((error) => logger.error('Birthdays', 'Calendrier impossible :', error));
  await prisma.birthdayAnnouncement.deleteMany({
    where: { guildId: { in: guildIds }, createdAt: { lt: new Date(now.getTime() - WISH_WINDOW_MS) } },
  }).catch((error) => logger.warn('Birthdays', 'Purge des annonces impossible :', error));
}

async function celebrateGuild(
  client: Client,
  guildId: string,
  rows: Array<{ id: string; userId: string; day: number; month: number; lastCelebratedYear: number | null }>,
  now: Date,
  networked: boolean,
): Promise<void> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const { today, hour } = await guildClock(guildId, now);
  let due = rows.filter((row) => row.lastCelebratedYear !== today.year && isCelebratedOn(row, today));
  if (due.length === 0) return;

  const config = await getBirthdayConfig(guildId);
  if (!isAnnounceDue(hour, config.announceHour)) return;
  if (!(await isModuleEnabled(guildId, BIRTHDAY_MODULE))) return;

  if (networked) {
    // `lastCelebratedYear` est commun au réseau : seule la trace dit ce que CE serveur a fêté.
    const done = await prisma.birthdayCelebration.findMany({
      where: { guildId, year: today.year, userId: { in: due.map((row) => row.userId) } },
      select: { userId: true },
    });
    const celebratedHere = new Set(done.map((row) => row.userId));
    due = due.filter((row) => !celebratedHere.has(row.userId));
    if (due.length === 0) return;
  }

  const members = await fetchPresentMembers(guild, due.map((row) => row.userId));
  const celebrated: GuildMember[] = [];
  for (const row of due) {
    const member = members.get(row.userId);
    if (!member) {
      if (networked && (await isElsewhereInNetwork(client, guildId, row.userId))) continue;
      // Parti pendant que le bot ne voyait pas le serveur : sa date est oubliée.
      await prisma.memberBirthday.deleteMany({ where: { id: row.id } });
      await markCalendarStale(guildId);
      continue;
    }

    // Réservation avant tout effet : un autre processus qui voit le même serveur,
    // le balayage suivant ou une date ressaisie ne fêtent pas une seconde fois.
    // La trace part sans `announcedAt` : l'annonce est publiée juste après.
    const { count } = await prisma.birthdayCelebration.createMany({
      data: [{ guildId, userId: row.userId, year: today.year }],
      skipDuplicates: true,
    });
    // En réseau, cette marque commune priverait les autres serveurs de leur fête.
    if (!networked) await prisma.memberBirthday.updateMany({ where: { id: row.id }, data: { lastCelebratedYear: today.year } });
    if (count > 0) celebrated.push(member);
  }
  if (celebrated.length === 0) return;

  const locale = await resolveGuildLocale(guildId);
  for (const member of celebrated) await rewardMember(client, member, config, locale);
}

/**
 * Publie les annonces en attente : celles des fêtes qui viennent d'avoir lieu,
 * et celles qui ont échoué plus tôt dans la journée, salon supprimé ou droits
 * retirés. Le lendemain, une annonce manquée n'aurait plus de sens.
 */
async function announcePending(client: Client, guildIds: string[], now: Date): Promise<void> {
  const rows = await prisma.birthdayCelebration.findMany({
    // Deux jours couvrent tous les fuseaux ; la journée exacte se lit serveur par serveur.
    where: { guildId: { in: guildIds }, announcedAt: null, createdAt: { gte: new Date(now.getTime() - 2 * 86_400_000) } },
    select: { guildId: true, userId: true, year: true, announceAttempts: true, createdAt: true },
  });

  const rowsByGuild = new Map<string, typeof rows>();
  for (const row of rows) rowsByGuild.set(row.guildId, [...(rowsByGuild.get(row.guildId) ?? []), row]);

  for (const [guildId, guildRows] of rowsByGuild) {
    try {
      await announceGuild(client, guildId, guildRows, now);
    } catch (error) {
      logger.error('Birthdays', `Annonce des anniversaires impossible sur ${guildId} :`, error);
    }
  }
}

async function announceGuild(
  client: Client,
  guildId: string,
  rows: Array<{ userId: string; year: number; announceAttempts: number; createdAt: Date }>,
  now: Date,
): Promise<void> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const timezone = await resolveGuildTimezone(guildId);
  const today = localDateIn(now, timezone);
  const todays = rows.filter((row) => dateKey(localDateIn(row.createdAt, timezone)) === dateKey(today));
  if (todays.length === 0) return;
  if (!(await isModuleEnabled(guildId, BIRTHDAY_MODULE))) return;

  // Réservation : un autre processus qui voit le serveur ne publie pas la même annonce.
  const claimed: typeof todays = [];
  for (const row of todays) {
    const { count } = await prisma.birthdayCelebration.updateMany({
      where: { guildId, userId: row.userId, year: row.year, announcedAt: null },
      data: { announcedAt: now },
    });
    if (count > 0) claimed.push(row);
  }
  if (claimed.length === 0) return;
  const claimedIds = claimed.map((row) => row.userId);
  const release = (userIds: string[], data: Prisma.BirthdayCelebrationUpdateManyMutationInput) =>
    prisma.birthdayCelebration.updateMany({ where: { guildId, year: today.year, userId: { in: userIds } }, data });

  // Discord injoignable : les annonces repassent en attente, sans compter d'échec.
  const members = await fetchPresentMembers(guild, claimedIds).catch(async (error: unknown) => {
    await release(claimedIds, { announcedAt: null });
    throw error;
  });

  const config = await getBirthdayConfig(guildId);
  const locale = await resolveGuildLocale(guildId);
  // Un membre parti depuis sa fête n'est plus annoncé : sa trace reste close.
  const missed = await announce(guild, claimedIds.flatMap((userId) => members.get(userId) ?? []), config, locale);
  if (missed.length === 0) return;

  await release(missed.map((member) => member.id), { announcedAt: null, announceAttempts: { increment: 1 } });
  const firstMisses = missed.filter((member) => claimed.find((row) => row.userId === member.id)?.announceAttempts === 0);
  await warnMissedAnnouncement(guild, config, firstMisses, locale)
    .catch((error) => logger.warn('Birthdays', `Staff non prévenu de l'annonce manquée sur ${guildId} :`, error));
}

/**
 * Membres qui seront fêtés le jour donné : encore sur le serveur et pas déjà
 * fêtés cette année, par exemple avant de déplacer leur date. Si Discord ne
 * répond pas, la liste reste entière plutôt que de taire un anniversaire.
 */
async function celebratedTomorrow(client: Client, guildId: string, tomorrow: CalendarDate): Promise<string[]> {
  const rows = await prisma.memberBirthday.findMany({
    where: { guildId, OR: storedDatesCelebratedOn(tomorrow) },
    select: { userId: true },
  });
  if (rows.length === 0) return [];

  const candidates = rows.map((row) => row.userId);
  const done = await prisma.birthdayCelebration.findMany({
    where: { guildId, year: tomorrow.year, userId: { in: candidates } },
    select: { userId: true },
  });
  const celebrated = new Set(done.map((row) => row.userId));
  const pending = candidates.filter((userId) => !celebrated.has(userId));

  const guild = client.guilds.cache.get(guildId);
  if (!guild || pending.length === 0) return pending;
  const present = await fetchPresentMembers(guild, pending).catch(() => null);
  return present ? pending.filter((userId) => present.has(userId)) : pending;
}

/** La veille, à l'heure de l'annonce : la liste de ceux qui seront fêtés demain. */
async function remindStaff(client: Client, guildIds: string[], now: Date): Promise<void> {
  const configs = await prisma.birthdayConfig.findMany({
    where: { guildId: { in: guildIds }, reminderChannelId: { not: null } },
    select: { guildId: true, reminderChannelId: true, announceHour: true, lastReminderOn: true },
  });

  for (const config of configs) {
    try {
      const { today, hour } = await guildClock(config.guildId, now);
      const key = dateKey(today);
      if (config.lastReminderOn === key || !isAnnounceDue(hour, config.announceHour)) continue;
      if (!(await isModuleEnabled(config.guildId, BIRTHDAY_MODULE))) continue;

      // Réservation, comme pour la fête : un seul rappel par jour.
      const { count } = await prisma.birthdayConfig.updateMany({
        where: { guildId: config.guildId, OR: [{ lastReminderOn: null }, { lastReminderOn: { not: key } }] },
        data: { lastReminderOn: key },
      });
      if (count === 0) continue;

      let sent = false;
      try {
        const userIds = await celebratedTomorrow(client, config.guildId, addDays(today, 1));
        if (userIds.length === 0) continue;

        const channel = await client.channels.fetch(config.reminderChannelId!);
        if (!channel?.isSendable()) throw new Error(`Salon ${config.reminderChannelId} fermé au bot`);
        const locale = await resolveGuildLocale(config.guildId);
        for (const users of mentionBatches(userIds, locale)) {
          await channel.send({
            content: m.bday_reminder({ users }, { locale }),
            // Le staff lit la liste ; les membres ne sont pas notifiés la veille.
            allowedMentions: { parse: [] },
          });
          sent = true;
        }
      } catch (error) {
        // Rien n'est parti : la réservation est rendue, le balayage suivant réessaie jusqu'au soir.
        if (!sent) {
          await prisma.birthdayConfig.updateMany({
            where: { guildId: config.guildId, lastReminderOn: key },
            data: { lastReminderOn: config.lastReminderOn },
          });
        }
        throw error;
      }
    } catch (error) {
      logger.warn('Birthdays', `Rappel du staff impossible sur ${config.guildId} :`, error);
    }
  }
}

/**
 * Calendrier du mois : une image de la grille avec la photo de chaque membre au
 * jour de sa fête, et les mêmes noms en texte sous le titre, que les lecteurs
 * d'écran savent lire. Seuls les membres qui l'ont accepté y figurent.
 */
async function renderCalendar(
  client: Client,
  guildId: string,
  today: CalendarDate,
  locale: BotLocale,
): Promise<{ image: Buffer; title: string; byDay: Map<number, string[]> }> {
  const rows = await prisma.memberBirthday.findMany({
    // Le 29 février se fête le 1er mars les années non bissextiles : février est lu avec mars.
    where: { guildId, month: { in: today.month === 3 ? [2, 3] : [today.month] }, showInCalendar: true },
    select: { userId: true, day: true, month: true },
  });
  const byDay = celebratedByDay(rows, today.year, today.month);
  const identities = await getMemberIdentities(client, guildId, [...byDay.values()].flat());

  const monthName = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(today.year, today.month - 1, 1)));
  const title = m.bday_calendar_title({ month: monthName }, { locale });

  const image = await renderBirthdayCalendar({
    year: today.year,
    month: today.month,
    today,
    locale,
    title,
    byDay,
    members: new Map([...identities].map(([id, identity]) => [id, { displayName: identity.displayName, avatarUrl: identity.avatarUrl || null }])),
  });
  return { image, title, byDay };
}

/** Image du calendrier du mois en cours, telle que le salon la montrerait : pour l'aperçu du dashboard. */
export async function renderCalendarPreview(client: Client, guildId: string, now = new Date()): Promise<Buffer> {
  const today = localDateIn(now, await resolveGuildTimezone(guildId));
  const { image } = await renderCalendar(client, guildId, today, await resolveGuildLocale(guildId));
  return image;
}

async function buildCalendarMessage(
  client: Client,
  guildId: string,
  today: CalendarDate,
  locale: BotLocale,
): Promise<Pick<MessageCreateOptions, 'embeds' | 'files' | 'allowedMentions'>> {
  const { image, title, byDay } = await renderCalendar(client, guildId, today, locale);
  const lines = [...byDay].map(([day, userIds]) =>
    `**${formatBirthday({ day, month: today.month }, locale)}** : ${joinMentions(userIds, locale)}`);

  const embed = new EmbedBuilder()
    .setTitle(title)
    .setDescription(lines.length > 0 ? lines.join('\n').slice(0, 4000) : m.bday_calendar_empty({}, { locale }))
    .setImage(`attachment://${CALENDAR_FILE}`)
    .setFooter({ text: m.bday_calendar_footer({}, { locale }) })
    .setColor(0xF47FFF);
  return {
    embeds: [embed],
    files: [new AttachmentBuilder(image, { name: CALENDAR_FILE })],
    allowedMentions: { parse: [] },
  };
}

async function refreshCalendars(client: Client, guildIds: string[], now: Date): Promise<void> {
  const configs = await prisma.birthdayConfig.findMany({
    where: { guildId: { in: guildIds }, calendarChannelId: { not: null } },
    select: { guildId: true, calendarChannelId: true, calendarMessageId: true, calendarKey: true },
  });

  for (const config of configs) {
    try {
      // Une fois par jour au plus : le jour mis en avant avance, les photos changées suivent.
      const { today } = await guildClock(config.guildId, now);
      const key = dateKey(today);
      if (config.calendarKey === key) continue;
      if (!(await isModuleEnabled(config.guildId, BIRTHDAY_MODULE))) continue;

      const channel = await client.channels.fetch(config.calendarChannelId!).catch(() => null);
      if (!channel?.isSendable()) continue;

      const locale = await resolveGuildLocale(config.guildId);
      const payload = await buildCalendarMessage(client, config.guildId, today, locale);
      // Seul « message inconnu » prouve que le calendrier a été supprimé : une
      // panne passagère remonte et le balayage suivant réessaie, sans doublon.
      const existing = config.calendarMessageId
        ? await channel.messages.fetch(config.calendarMessageId).catch((error: unknown) => {
          if (error instanceof DiscordAPIError && Number(error.code) === RESTJSONErrorCodes.UnknownMessage) return null;
          throw error;
        })
        : null;
      const message = existing
        // `attachments: []` retire l'ancienne image : sans lui, Discord garderait les deux.
        ? await existing.edit({ ...payload, attachments: [] })
        : await channel.send(payload);

      await prisma.birthdayConfig.update({
        where: { guildId: config.guildId },
        data: { calendarMessageId: message.id, calendarKey: key },
      });
    } catch (error) {
      logger.warn('Birthdays', `Calendrier impossible sur ${config.guildId} :`, error);
    }
  }
}
