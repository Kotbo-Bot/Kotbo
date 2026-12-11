/** Lecture des événements planifiés d'un serveur, partagée par le planning et les modules qui en créent. */
import { cache } from '../../utils/cache.js';
import { getClient } from '../../utils/client.js';

export interface DiscordEventRow {
  id: string;
  name: string;
  description: string | null;
  start: string | null;
  end: string | null;
  status: number;
  location: string | null;
  channelId: string | null;
  userCount: number | null;
  url: string;
}

/** Evenements Discord du serveur, gardes une minute : la page relit a chaque changement de periode. */
export async function fetchDiscordEvents(guildId: string): Promise<DiscordEventRow[]> {
  return cache.wrap(`guild:${guildId}:planning-discord-events`, 60, async () => {
    const guild = getClient()?.guilds.cache.get(guildId);
    if (!guild) return [];
    const events = await guild.scheduledEvents.fetch({ withUserCount: true }).catch(() => null);
    if (!events) return [];
    return [...events.values()].map((e) => ({
      id: e.id,
      name: e.name,
      description: e.description,
      start: e.scheduledStartAt?.toISOString() ?? null,
      end: e.scheduledEndAt?.toISOString() ?? null,
      status: e.status,
      location: e.entityMetadata?.location ?? null,
      channelId: e.channelId,
      userCount: e.userCount ?? null,
      url: e.url,
    }));
  });
}

/** Membres « intéressés » par événement. Sans identifiant à chercher, Discord n'est pas interrogé. */
export async function interestedCounts(guildId: string, eventIds: Array<string | null>): Promise<Map<string, number>> {
  if (!eventIds.some(Boolean)) return new Map();
  const events = await fetchDiscordEvents(guildId);
  return new Map(events.flatMap((event) => (event.userCount === null ? [] : [[event.id, event.userCount] as const])));
}
