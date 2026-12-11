import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type Client, type RepliableInteraction } from 'discord.js';
import { Prisma } from '@prisma/client';
import { customEventBlocker, isCustomEventReminderDue, readCustomEventSettings } from '@kotbo/shared';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { fetchGuildChannel } from '../../utils/panelMessage.js';

/** Une mention tient en 23 caractères au plus : 80 restent sous les 2 000 du message et les 100 mentions autorisées. */
const MENTIONS_PER_MESSAGE = 80;
const DAY_MS = 24 * 3600_000;

export type RegistrationOutcome =
  | { status: 'registered'; count: number; maxEntries: number }
  | { status: 'already' }
  | { status: 'closed'; message: string };

/**
 * Inscrit un membre à un événement. Compter puis écrire sous un verrou de
 * l'événement : deux clics simultanés ne prennent pas la même dernière place.
 * Un tournoi rapide garde ses propres règles, vérifiées avant d'arriver ici.
 */
export async function registerParticipant(input: {
  eventId: string;
  guildId: string;
  userId: string;
  username: string;
  userTag: string;
  formData?: Record<string, string>;
}): Promise<RegistrationOutcome> {
  const { eventId, guildId, userId, formData } = input;
  return prisma.$transaction(async (tx): Promise<RegistrationOutcome> => {
    // `$executeRaw` et non `$queryRaw` : l'adaptateur pg refuse de lire une colonne `void`.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`event-registration:${eventId}`}))`;
    const event = await tx.event.findFirst({ where: { id: eventId, guildId }, select: { type: true, status: true, config: true } });
    if (!event) return { status: 'closed', message: 'Événement introuvable.' };

    const existing = await tx.customEventRegistration.findUnique({ where: { eventId_userId: { eventId, userId } } });
    if (existing) return { status: 'already' };

    const count = await tx.customEventRegistration.count({ where: { eventId } });
    const isCustom = event.type === 'CUSTOM';
    const blocker = isCustom ? customEventBlocker(event, count) : null;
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
    return { status: 'registered', count: count + 1, maxEntries: isCustom ? readCustomEventSettings(event.config).maxEntries : 0 };
  });
}

/** Réponse privée à une demande d'inscription. Déjà inscrit à un événement : un bouton permet de se désinscrire. */
export async function replyRegistrationOutcome(interaction: RepliableInteraction, eventId: string, outcome: RegistrationOutcome) {
  if (outcome.status === 'already') return replyAlreadyRegistered(interaction, eventId);
  const content = outcome.status === 'closed'
    ? outcome.message
    : `Tu es inscrit à cet événement.${outcome.maxEntries ? ` Places prises : ${outcome.count}/${outcome.maxEntries}.` : ''}`;
  return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

async function replyAlreadyRegistered(interaction: RepliableInteraction, eventId: string) {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { type: true } });
  // Tournoi rapide : l'arbre dépend des inscrits, seul l'organisateur en retire.
  const components = event?.type === 'CUSTOM'
    ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`event-custom-unregister:${eventId}`).setLabel('Me désinscrire').setStyle(ButtonStyle.Danger),
    )]
    : [];
  return interaction.reply({ content: 'Tu es déjà inscrit à cet événement.', components, flags: MessageFlags.Ephemeral });
}

/** Bouton « Me désinscrire » : il n'agit que sur l'inscription de celui qui clique. */
export async function handleCustomEventUnregisterButton(interaction: ButtonInteraction, eventId: string) {
  const event = await prisma.event.findFirst({
    where: { id: eventId, guildId: interaction.guildId!, type: 'CUSTOM' },
    select: { status: true },
  });
  if (!event) return interaction.update({ content: 'Événement introuvable.', components: [] });
  if (event.status === 'COMPLETED' || event.status === 'CANCELLED') {
    return interaction.update({ content: 'Cet événement est terminé.', components: [] });
  }
  const { count } = await prisma.customEventRegistration.deleteMany({ where: { eventId, userId: interaction.user.id } });
  return interaction.update({
    content: count ? "Tu n'es plus inscrit à cet événement." : "Tu n'étais pas inscrit à cet événement.",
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
    // Serveur tenu par un autre shard : c'est lui qui enverra.
    if (!client.guilds.cache.has(event.guildId)) continue;
    const startsAt = new Date(event.triggerValue!);
    if (!isCustomEventReminderDue(event.config, startsAt, now)) continue;

    const claimed = await prisma.event.updateMany({ where: { id: event.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!claimed.count) continue;

    let sent = false;
    try {
      const registrations = await prisma.customEventRegistration.findMany({
        where: { eventId: event.id },
        orderBy: { createdAt: 'asc' },
        select: { userId: true },
      });
      if (!registrations.length) continue;

      const channel = await fetchGuildChannel(client, event.guildId, event.announcementChannelId!);
      if (!channel?.isSendable()) throw new Error("salon d'annonce introuvable ou fermé au bot");

      const userIds = registrations.map((registration) => registration.userId);
      for (let i = 0; i < userIds.length; i += MENTIONS_PER_MESSAGE) {
        const users = userIds.slice(i, i + MENTIONS_PER_MESSAGE);
        const intro = i === 0 ? `Rappel : **${event.title}** commence <t:${Math.floor(startsAt.getTime() / 1000)}:R>.\n` : '';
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
