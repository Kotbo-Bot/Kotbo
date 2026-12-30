/**
 * Ce que Discord affiche d'un événement personnalisé ou d'un tournoi rapide : l'événement
 * planifié du serveur et le message d'annonce. Tous deux suivent l'événement quand il est
 * modifié, et partent avec lui.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
  type Guild,
} from 'discord.js';
import type { Event } from '@prisma/client';
import { readCustomEventSettings } from '@kotbo/shared';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { COLORS } from '../../utils/embeds.js';
import { resolveEmojiShortcodes } from '../../utils/emojis.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { logger } from '../../utils/logger.js';
import { resolveTextMentions } from '../../utils/mentions.js';
import { fetchGuildChannel } from '../../utils/panelMessage.js';
import { deleteMirrorEvent, syncMirrorEvent } from './mirrorEvent.js';
import { customEventStart, customMirrorEvent } from './mirrorEventPlan.js';

const isAnnounced = (event: Pick<Event, 'type'>) => event.type === 'CUSTOM' || event.type === 'TOURNAMENT';

/**
 * Accorde l'événement planifié Discord à l'événement en base. Un brouillon n'en gagne un
 * que sur demande (`create`) : à sa création si le staff l'a coché, sinon à la publication.
 */
export async function syncCustomDiscordEvent(client: Client, eventId: string, { create = false } = {}): Promise<void> {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event || !isAnnounced(event)) return;
  if (!event.discordEventId && event.status === 'DRAFT' && !create) return;
  const guild = await client.guilds.fetch(event.guildId).catch(() => null);
  if (!guild) return;

  // Republier un événement terminé le rouvre : son statut ne change qu'après l'envoi.
  const wanted = customMirrorEvent(create ? { ...event, status: 'PUBLISHED' } : event, new Date());
  await syncMirrorEvent(guild, event.discordEventId, wanted, async (discordEventId) => {
    const saved = await prisma.event.updateMany({
      where: { id: eventId, status: event.status, discordEventId: event.discordEventId },
      data: { discordEventId },
    });
    return saved.count > 0;
  });
}

async function announcementMessage(event: Event, guild: Guild) {
  const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
  const embed = new EmbedBuilder()
    .setTitle(resolveEmojiShortcodes(`📅 ${event.title}`))
    .setColor(COLORS.info)
    .setTimestamp();
  if (event.description) embed.setDescription(resolveEmojiShortcodes(resolveTextMentions(guild, event.description)));

  const startsAt = customEventStart(event);
  if (startsAt) embed.addFields({ name: '🕒 Date', value: `<t:${Math.floor(startsAt.getTime() / 1000)}:F>`, inline: true });

  const { maxEntries, teamSize } = readCustomEventSettings(event.config);
  if (event.type === 'CUSTOM' && maxEntries) embed.addFields({ name: m.evt_ann_seats({}, o), value: String(maxEntries), inline: true });
  if (event.type === 'CUSTOM' && teamSize > 1) {
    embed.addFields({ name: m.evt_team_field({}, o), value: m.evt_team_field_value({ size: teamSize }, o), inline: true });
  }

  embed.addFields({
    name: m.evt_ann_signup_field({}, o),
    value: event.formId ? m.evt_ann_signup_form({}, o) : m.evt_ann_signup_direct({}, o),
    inline: false,
  });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`event-custom-register:${event.id}`).setLabel(m.evt_ann_signup_btn({}, o)).setStyle(ButtonStyle.Primary),
  );
  if (event.type === 'TOURNAMENT') {
    const { tournamentPublicUrl } = await import('./tournament/tournamentService.js');
    row.addComponents(new ButtonBuilder()
      .setLabel(m.evt_ann_follow_btn({}, o))
      .setStyle(ButtonStyle.Link)
      .setURL(tournamentPublicUrl(event.guildId, event.id)));
  }

  // L'événement a pu être supprimé depuis Discord : pas de lien mort.
  const discordEvent = event.discordEventId ? await guild.scheduledEvents.fetch(event.discordEventId).catch(() => null) : null;
  if (discordEvent) {
    const url = `https://discord.com/events/${guild.id}/${discordEvent.id}`;
    row.addComponents(new ButtonBuilder().setLabel(m.evt_ann_discord_btn({}, o)).setStyle(ButtonStyle.Link).setURL(url));
    embed.addFields({ name: m.evt_ann_discord_field({}, o), value: m.evt_ann_discord_link({ url }, o), inline: true });
  }

  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

async function sendAnnouncement(client: Client, event: Event): Promise<string> {
  const channel = await fetchGuildChannel(client, event.guildId, event.announcementChannelId);
  if (!channel?.isSendable()) throw new Error("Salon d'annonce introuvable ou fermé au bot");
  return (await channel.send(await announcementMessage(event, channel.guild))).id;
}

/** Retire une annonce. Un message ou un salon déjà disparu n'est pas une erreur. */
async function deleteAnnouncement(client: Client, guildId: string, channelId: string | null, messageId: string | null): Promise<void> {
  if (!messageId) return;
  const channel = await fetchGuildChannel(client, guildId, channelId);
  if (channel?.isTextBased()) await channel.messages.delete(messageId).catch(() => null);
}

/** Remet l'annonce à jour là où elle est, ou la déménage si le salon a changé. */
async function refreshAnnouncement(client: Client, eventId: string, previousChannelId: string | null): Promise<void> {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event?.announcementMessageId || !isAnnounced(event)) return;

  if (event.announcementChannelId && event.announcementChannelId !== previousChannelId) {
    try {
      const announcementMessageId = await sendAnnouncement(client, event);
      await prisma.event.update({ where: { id: eventId }, data: { announcementMessageId } });
      await deleteAnnouncement(client, event.guildId, previousChannelId, event.announcementMessageId);
      return;
    } catch (error) {
      logger.warn('EventService', `Annonce de l'événement ${eventId} non déplacée, l'ancienne reste :`, error);
    }
  }

  const channel = await fetchGuildChannel(client, event.guildId, previousChannelId);
  if (channel?.isTextBased()) await channel.messages.edit(event.announcementMessageId, await announcementMessage(event, channel.guild));
}

/**
 * Après une modification : l'événement Discord puis l'annonce, qui y renvoie. Ne lève pas,
 * la modification est déjà enregistrée. Discord limite fort les événements : l'appelant
 * n'attend que si l'annonce change de salon, pour qu'une publication qui suit la retrouve.
 */
export async function followCustomEventUpdate(
  client: Client,
  before: Pick<Event, 'announcementChannelId'>,
  after: Pick<Event, 'id' | 'announcementChannelId'>,
): Promise<void> {
  const followed = syncCustomDiscordEvent(client, after.id)
    .then(() => refreshAnnouncement(client, after.id, before.announcementChannelId))
    .catch((error: unknown) => logger.warn('EventService', `Événement ${after.id} non mis à jour sur Discord :`, error));
  if (before.announcementChannelId !== after.announcementChannelId) await followed;
}

/** Sans attendre : l'événement planifié d'un événement terminé ou annulé. */
export function queueCustomDiscordEventSync(client: Client, eventId: string): void {
  syncCustomDiscordEvent(client, eventId).catch((error: unknown) => {
    logger.warn('EventService', `Événement Discord de l'événement ${eventId} non mis à jour :`, error);
  });
}

/** Retire de Discord un événement supprimé de la base. */
export async function removeCustomEventFromDiscord(
  client: Client,
  event: Pick<Event, 'guildId' | 'discordEventId' | 'announcementChannelId' | 'announcementMessageId'>,
): Promise<void> {
  if (event.discordEventId) {
    void client.guilds.fetch(event.guildId).then((guild) => deleteMirrorEvent(guild, event.discordEventId)).catch(() => null);
  }
  await deleteAnnouncement(client, event.guildId, event.announcementChannelId, event.announcementMessageId);
}

/** Publie l'événement : événement planifié et annonce, selon ses réglages. Republier remplace l'annonce. */
export async function publishCustomEventAnnouncement(client: Client, eventId: string) {
  await syncCustomDiscordEvent(client, eventId, { create: true });
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw new Error('Evenement introuvable');
  if (!isAnnounced(event)) throw new Error("Cet evenement n'est pas de type CUSTOM");

  const { sendEmbed } = (event.config ?? {}) as { sendEmbed?: boolean };
  let messageId: string | null = null;
  if (sendEmbed !== false) {
    if (!event.announcementChannelId) throw new Error("Aucun salon d'annonce configure pour cet evenement");
    messageId = await sendAnnouncement(client, event);
  }

  const published = await prisma.event.update({
    where: { id: eventId },
    data: { status: 'PUBLISHED', ...(messageId ? { announcementMessageId: messageId } : {}) },
  });
  if (messageId) await deleteAnnouncement(client, event.guildId, event.announcementChannelId, event.announcementMessageId);

  logger.info('EventService', `Annonce publiee pour l evenement CUSTOM ${eventId}`);
  kotboEventBus.publish('event:published', {
    guildId: published.guildId,
    eventId,
    title: published.title,
    channelId: messageId ? published.announcementChannelId : null,
    timestamp: Date.now(),
  });
  return { event: published, messageId };
}
