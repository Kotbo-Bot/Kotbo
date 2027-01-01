import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type Client, type RepliableInteraction } from 'discord.js';
import { Prisma } from '@prisma/client';
import { customEventBlocker, isCustomEventReminderDue, readCustomEventSettings } from '@kotbo/shared';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { fetchGuildChannel } from '../../utils/panelMessage.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

/** Une mention tient en 23 caractères au plus : 80 restent sous les 2 000 du message et les 100 mentions autorisées. */
const MENTIONS_PER_MESSAGE = 80;
const DAY_MS = 24 * 3600_000;

export type RegistrationOutcome =
  | { status: 'registered'; count: number; maxEntries: number; teamSize: number }
  | { status: 'already' }
  | { status: 'closed'; message: string };

/** Toute écriture des inscriptions d'un événement passe sous ce verrou. */
export function withEventLock<T>(eventId: string, run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    // `$executeRaw` et non `$queryRaw` : l'adaptateur pg refuse de lire une colonne `void`.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`event-registration:${eventId}`}))`;
    return run(tx);
  });
}

/** L'inscription d'une personne, comme capitaine ou comme coéquipier. */
export const registrationOf = (eventId: string, userId: string) => ({ eventId, OR: [{ userId }, { teamMemberIds: { has: userId } }] });

/**
 * Inscrit un membre à un événement. Compter puis écrire sous un verrou de
 * l'événement : deux clics simultanés ne prennent pas la même dernière place.
 * Un tournoi rapide garde ses propres règles, revérifiées ici sous le même verrou.
 */
export async function registerParticipant(input: {
  eventId: string;
  guildId: string;
  userId: string;
  username: string;
  userTag: string;
  formData?: Record<string, string>;
  locale?: BotLocale;
}): Promise<RegistrationOutcome> {
  const { eventId, guildId, userId, formData } = input;
  return withEventLock(eventId, async (tx): Promise<RegistrationOutcome> => {
    const event = await tx.event.findFirst({ where: { id: eventId, guildId }, select: { type: true, status: true, config: true } });
    if (!event) return { status: 'closed', message: m.y5_customEventRegistration_not_found({}, { locale: input.locale ?? await resolveGuildLocale(guildId) }) };

    const existing = await tx.customEventRegistration.findFirst({ where: registrationOf(eventId, userId) });
    if (existing) return { status: 'already' };

    const count = await tx.customEventRegistration.count({ where: { eventId } });
    const isCustom = event.type === 'CUSTOM';
    let blocker = isCustom ? customEventBlocker(event, count) : null;
    if (event.type === 'TOURNAMENT') {
      const { registrationBlocker } = await import('./tournament/tournamentService.js');
      const seeded = await tx.customEventRegistration.count({ where: { eventId, seed: { not: null } } });
      blocker = registrationBlocker(event, { seeded: seeded > 0, count }, input.locale ?? await resolveGuildLocale(guildId));
    }
    if (blocker) return { status: 'closed', message: blocker };

    await tx.customEventRegistration.create({
      data: {
        eventId,
        guildId,
        userId,
        username: input.username,
        userTag: input.userTag,
        formData: formData ?? Prisma.JsonNull,
      },
    });
    const { maxEntries, teamSize } = readCustomEventSettings(event.config);
    return { status: 'registered', count: count + 1, maxEntries: isCustom ? maxEntries : 0, teamSize: isCustom ? teamSize : 1 };
  });
}

/**
 * Transmet aux workflows une inscription acquise. À appeler une fois l'inscription
 * définitive : avec un formulaire, après l'enregistrement des réponses.
 */
export async function publishEventRegistration(eventId: string, guildId: string, userId: string, outcome: Extract<RegistrationOutcome, { status: 'registered' }>): Promise<void> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { title: true } });
  if (!event) return;
  kotboEventBus.publish('event:registered', {
    guildId,
    eventId,
    title: event.title,
    userId,
    registrations: outcome.count,
    maxEntries: outcome.maxEntries,
    timestamp: Date.now(),
  });
}

/** Réponse privée à une demande d'inscription. Déjà inscrit à un événement : un bouton permet de se désinscrire. */
export async function replyRegistrationOutcome(interaction: RepliableInteraction, eventId: string, outcome: RegistrationOutcome) {
  if (outcome.status !== 'closed') {
    const event = await prisma.event.findUnique({ where: { id: eventId }, select: { type: true, config: true } });
    if (event?.type === 'CUSTOM' && readCustomEventSettings(event.config).teamSize > 1) {
      const { replyTeamState } = await import('./customEventTeams.js');
      if (await replyTeamState(interaction, eventId)) return;
    }
  }
  if (outcome.status === 'already') return replyAlreadyRegistered(interaction, eventId);
  const o = { locale: await getEffectiveLocale(interaction) };
  const content = outcome.status === 'closed'
    ? outcome.message
    : m.y5_customEventRegistration_registered({}, o) + (outcome.maxEntries ? m.y5_customEventRegistration_seats({ count: outcome.count, max: outcome.maxEntries }, o) : '');
  return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

async function replyAlreadyRegistered(interaction: RepliableInteraction, eventId: string) {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { type: true } });
  const o = { locale: await getEffectiveLocale(interaction) };
  // Tournoi rapide : l'arbre dépend des inscrits, seul l'organisateur en retire.
  const components = event?.type === 'CUSTOM'
    ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`event-custom-unregister:${eventId}`).setLabel(m.y5_customEventRegistration_unregister_button({}, o)).setStyle(ButtonStyle.Danger),
    )]
    : [];
  return interaction.reply({ content: m.y5_customEventRegistration_already({}, o), components, flags: MessageFlags.Ephemeral });
}

/** Bouton « Me désinscrire » : il n'agit que sur l'inscription de celui qui clique. */
export async function handleCustomEventUnregisterButton(interaction: ButtonInteraction, eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, guildId: interaction.guildId!, type: 'CUSTOM' },
    select: { status: true },
  });
  const o = { locale: await getEffectiveLocale(interaction) };
  if (!event) return interaction.update({ content: m.y5_customEventRegistration_not_found({}, o), components: [] });
  if (event.status === 'COMPLETED' || event.status === 'CANCELLED') {
    return interaction.update({ content: m.y5_customEventRegistration_ended({}, o), components: [] });
  }
  const userId = interaction.user.id;
  const count = await withEventLock(eventId, async (tx) => {
    // Le capitaine qui part emporte l'équipe ; un coéquipier ne fait que libérer sa place.
    const captain = await tx.customEventRegistration.deleteMany({ where: { eventId, userId } });
    if (captain.count) return captain.count;
    const team = await tx.customEventRegistration.findFirst({ where: { eventId, teamMemberIds: { has: userId } } });
    if (!team) return 0;
    await tx.customEventRegistration.update({ where: { id: team.id }, data: { teamMemberIds: team.teamMemberIds.filter((id) => id !== userId) } });
    return 1;
  });
  return interaction.update({
    content: count ? m.y5_customEventRegistration_unregistered({}, o) : m.y5_customEventRegistration_was_not_registered({}, o),
    components: [],
  });
}

/**
 * Prévient les inscrits avant le début, dans le salon d'annonce et non en
 * message privé. Appelé chaque minute ; `reminderSentAt` est posé avant l'envoi
 * pour que deux passages simultanés n'en envoient qu'un.
 */
export async function remindUpcomingCustomEvents(client: Client, now = new Date()): Promise<void> {
  const events = await prisma.event.findMany({
    where: {
      // Chaque shard prévient ses propres serveurs.
      guildId: { in: [...client.guilds.cache.keys()] },
      type: 'CUSTOM',
      status: 'PUBLISHED',
      triggerType: 'SCHEDULED',
      reminderSentAt: null,
      announcementChannelId: { not: null },
      // Date stockée en texte ISO : ce tri écarte les événements passés, avec un
      // jour de marge pour les fuseaux ; la date exacte est vérifiée ensuite.
      triggerValue: { gte: new Date(now.getTime() - DAY_MS).toISOString() },
    },
  });

  for (const event of events) {
    const startsAt = new Date(event.triggerValue!);
    if (!isCustomEventReminderDue(event.config, startsAt, now)) continue;

    const claimed = await prisma.event.updateMany({ where: { id: event.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!claimed.count) continue;

    let sent = false;
    try {
      const registrations = await prisma.customEventRegistration.findMany({
        where: { eventId: event.id },
        orderBy: { createdAt: 'asc' },
        select: { userId: true, teamMemberIds: true },
      });
      if (!registrations.length) continue;

      const channel = await fetchGuildChannel(client, event.guildId, event.announcementChannelId!);
      if (!channel?.isSendable()) throw new Error("salon d'annonce introuvable ou fermé au bot");

      const userIds = registrations.flatMap((registration) => [registration.userId, ...registration.teamMemberIds]);
      const locale = await resolveGuildLocale(event.guildId, client.guilds.cache.get(event.guildId)?.preferredLocale);
      for (let i = 0; i < userIds.length; i += MENTIONS_PER_MESSAGE) {
        const users = userIds.slice(i, i + MENTIONS_PER_MESSAGE);
        const intro = i === 0 ? m.y5_customEventRegistration_reminder({ title: event.title, ts: Math.floor(startsAt.getTime() / 1000) }, { locale }) : '';
        await channel.send({ content: intro + users.map((id) => `<@${id}>`).join(' '), allowedMentions: { parse: [], users } });
        sent = true;
      }
    } catch (err) {
      logger.warn('EventService', `Rappel de l'événement ${event.id} non envoyé :`, err);
      // Rien n'est parti : on réessaie à la minute suivante, jusqu'au début. Un
      // envoi partiel n'est pas repris, il mentionnerait deux fois les premiers.
      if (!sent) await prisma.event.update({ where: { id: event.id }, data: { reminderSentAt: null } }).catch(() => null);
    }
  }
}
