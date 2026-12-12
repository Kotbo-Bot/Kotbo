import type { Guild } from 'discord.js';
import { createMirrorEvent } from './mirrorEvent.js';
import { START_MARGIN_MS, mirrorEventText } from './mirrorEventPlan.js';

/**
 * Événement planifié Discord miroir d'un giveaway : il démarre à l'heure du tirage et
 * pointe vers le message du concours.
 */

type EventSource = {
  prize: string;
  description: string | null;
  endsAt: Date;
  guildId: string;
  channelId: string;
  messageId: string | null;
};

const EVENT_DURATION_MS = 60 * 60_000;

/** Rend l'identifiant de l'événement, ou `null` : le giveaway reste valable sans lui. */
export async function createGiveawayEvent(
  guild: Guild,
  giveaway: EventSource,
  channelName: string,
): Promise<string | null> {
  const startsAt = new Date(Math.max(giveaway.endsAt.getTime(), Date.now() + START_MARGIN_MS));
  const event = await createMirrorEvent(guild, {
    ...mirrorEventText({ ...giveaway, title: giveaway.prize }, channelName),
    startsAt,
    endsAt: new Date(startsAt.getTime() + EVENT_DURATION_MS),
    live: false,
  });
  return event?.id ?? null;
}
