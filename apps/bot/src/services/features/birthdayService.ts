/**
 * Anniversaires des membres : enregistrement par le membre lui-même, oubli à
 * son départ, et fête du jour.
 *
 * Personne d'autre que le membre ne peut saisir sa date : ce service ne prend
 * jamais d'autre identifiant que celui de la personne qui agit.
 */

import { DiscordAPIError, RESTJSONErrorCodes, type Client } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildTimezone } from '../../utils/timezone.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { resolvePlaceholders } from '../../utils/placeholders.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { grantAutomaticRole } from './workflow/temporaryRoles.js';
import { BIRTHDAY_UPCOMING_DAYS, type BirthdaySettings } from '@kotbo/shared';
import {
  daysUntilBirthday,
  isValidBirthday,
  localDateIn,
  storedDatesCelebratedOn,
  type BirthdayDate,
  type CalendarDate,
} from './birthdayCalendar.js';

export const BIRTHDAY_MODULE = 'birthdays';

/** Durée pendant laquelle le rôle d'anniversaire est porté. */
const BIRTHDAY_ROLE_HOURS = 24;

export class InvalidBirthdayError extends Error {
  constructor() {
    super('Date d\'anniversaire invalide');
  }
}

export async function getBirthday(guildId: string, userId: string): Promise<BirthdayDate | null> {
  return prisma.memberBirthday.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { day: true, month: true },
  });
}

/**
 * Changer de date ne remet pas `lastCelebratedYear` à zéro : un membre déjà
 * fêté cette année ne l'est pas une seconde fois en déplaçant sa date.
 */
export async function setBirthday(guildId: string, userId: string, date: BirthdayDate): Promise<void> {
  if (!isValidBirthday(date.day, date.month)) throw new InvalidBirthdayError();
  await prisma.memberBirthday.upsert({
    where: { guildId_userId: { guildId, userId } },
    create: { guildId, userId, day: date.day, month: date.month },
    update: { day: date.day, month: date.month },
  });
}

/** Efface la date du membre. Renvoie faux s'il n'en avait pas. */
export async function removeBirthday(guildId: string, userId: string): Promise<boolean> {
  const { count } = await prisma.memberBirthday.deleteMany({ where: { guildId, userId } });
  return count > 0;
}

export async function getBirthdayConfig(guildId: string): Promise<BirthdaySettings> {
  const row = await prisma.birthdayConfig.findUnique({ where: { guildId } });
  return { channelId: row?.channelId ?? null, roleId: row?.roleId ?? null, message: row?.message ?? null };
}

export async function saveBirthdayConfig(guildId: string, patch: Partial<BirthdaySettings>): Promise<BirthdaySettings> {
  const row = await prisma.birthdayConfig.upsert({
    where: { guildId },
    create: { guildId, ...patch },
    update: patch,
  });
  return { channelId: row.channelId, roleId: row.roleId, message: row.message };
}

export async function countBirthdays(guildId: string): Promise<number> {
  return prisma.memberBirthday.count({ where: { guildId } });
}

export interface UpcomingBirthday extends BirthdayDate {
  userId: string;
  inDays: number;
}

/**
 * Anniversaires des `BIRTHDAY_UPCOMING_DAYS` prochains jours, dans le fuseau du
 * serveur, du plus proche au plus lointain. La fenêtre couvre au plus trois
 * mois : seuls ceux-là sont lus.
 */
export async function listUpcomingBirthdays(guildId: string, now = new Date()): Promise<UpcomingBirthday[]> {
  const today = localDateIn(now, await resolveGuildTimezone(guildId));
  const months = [0, 1, 2].map((offset) => ((today.month - 1 + offset) % 12) + 1);
  const rows = await prisma.memberBirthday.findMany({
    where: { guildId, month: { in: months } },
    select: { userId: true, day: true, month: true },
  });
  return rows
    .map((row) => ({ ...row, inDays: daysUntilBirthday(row, today) }))
    .filter((row) => row.inDays < BIRTHDAY_UPCOMING_DAYS)
    .sort((a, b) => a.inDays - b.inDays);
}

/** Jour et mois écrits en toutes lettres (« 14 juillet », « July 14 »). */
export function formatBirthday(date: BirthdayDate, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, date.month - 1, date.day)));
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

function isCelebratedOn(date: BirthdayDate, today: CalendarDate): boolean {
  return storedDatesCelebratedOn(today).some((d) => d.day === date.day && d.month === date.month);
}

/**
 * Balayage périodique : fête les anniversaires du jour, dans le fuseau de
 * chaque serveur. Seuls les serveurs de ce processus sont traités, le rôle ne
 * pouvant être posé que par le client qui voit le serveur.
 */
export async function celebrateBirthdays(client: Client, now = new Date()): Promise<void> {
  const guildIds = [...client.guilds.cache.keys()];
  if (guildIds.length === 0) return;

  const rows = await prisma.memberBirthday.findMany({
    where: { guildId: { in: guildIds }, OR: candidateDates(now) },
    select: { id: true, guildId: true, userId: true, day: true, month: true, lastCelebratedYear: true },
  });

  const todayByGuild = new Map<string, CalendarDate>();
  for (const row of rows) {
    try {
      let today = todayByGuild.get(row.guildId);
      if (!today) {
        today = localDateIn(now, await resolveGuildTimezone(row.guildId));
        todayByGuild.set(row.guildId, today);
      }
      if (row.lastCelebratedYear === today.year || !isCelebratedOn(row, today)) continue;
      if (!(await isModuleEnabled(row.guildId, BIRTHDAY_MODULE))) continue;
      await celebrate(client, row, today.year);
    } catch (error) {
      logger.error('Birthdays', `Fête de l'anniversaire ${row.id} impossible :`, error);
    }
  }
}

async function celebrate(
  client: Client,
  row: { id: string; guildId: string; userId: string },
  year: number,
): Promise<void> {
  const guild = client.guilds.cache.get(row.guildId);
  if (!guild) return;

  // Seul « membre inconnu » prouve un départ : une panne passagère de Discord
  // remonte au balayage, qui réessaiera, au lieu d'effacer la date.
  const member = await guild.members.fetch(row.userId).catch((error: unknown) => {
    if (error instanceof DiscordAPIError && Number(error.code) === RESTJSONErrorCodes.UnknownMember) return null;
    throw error;
  });
  if (!member) {
    // Parti pendant que le bot ne voyait pas le serveur : sa date est oubliée.
    await prisma.memberBirthday.deleteMany({ where: { id: row.id } });
    return;
  }

  // Réservation avant tout effet : un autre processus qui voit le même serveur,
  // ou le balayage suivant, ne fête pas une seconde fois.
  const { count } = await prisma.memberBirthday.updateMany({
    where: { id: row.id, OR: [{ lastCelebratedYear: null }, { lastCelebratedYear: { not: year } }] },
    data: { lastCelebratedYear: year },
  });
  if (count === 0) return;

  const config = await getBirthdayConfig(row.guildId);

  if (config.roleId) {
    await grantAutomaticRole(client, row.guildId, row.userId, config.roleId, {
      durationHours: BIRTHDAY_ROLE_HOURS,
      reason: 'Anniversaire',
    }).catch((error) => logger.warn('Birthdays', `Rôle d'anniversaire non donné à ${row.userId} sur ${row.guildId} :`, error));
  }

  if (config.channelId) {
    const channel = await guild.channels.fetch(config.channelId).catch(() => null);
    if (!channel?.isTextBased()) return;
    const content = config.message?.trim()
      ? resolvePlaceholders(config.message, { guild, member })
      : m.bday_announce_default({ user: `<@${member.id}>` }, { locale: await resolveGuildLocale(row.guildId) });
    // Seul le membre fêté est notifié, quoi que contienne le message.
    await channel.send({ content, allowedMentions: { users: [member.id] } });
  }
}
