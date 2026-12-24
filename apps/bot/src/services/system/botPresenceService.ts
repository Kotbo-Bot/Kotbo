/**
 * Statut Discord du bot. Posé une seule fois au démarrage, il disparaissait dès
 * que Discord ouvrait une nouvelle session : on le repose à chaque reconnexion,
 * et le tour périodique fait tourner les statuts et relit les réglages.
 */
import { Events, type Client, type PresenceData } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { presenceFrom } from './customBotProfile.js';
import { BOT_STATUS_KEY, BOT_STATUS_MIN_INTERVAL, DEFAULT_BOT_STATUS, parseBotStatus, presenceAt, type BotStatusSettings } from './botPresence.js';

interface PresenceContext {
  isDefault: boolean;
  slug: string;
  brandName: string;
  version: string;
}

export async function loadBotStatus(): Promise<BotStatusSettings> {
  const row = await prisma.botGlobalConfig.findUnique({ where: { key: BOT_STATUS_KEY } });
  if (!row) return DEFAULT_BOT_STATUS;
  try {
    return parseBotStatus(JSON.parse(row.value)) ?? DEFAULT_BOT_STATUS;
  } catch {
    return DEFAULT_BOT_STATUS;
  }
}

export async function saveBotStatus(settings: BotStatusSettings): Promise<void> {
  const value = JSON.stringify(settings);
  await prisma.botGlobalConfig.upsert({ where: { key: BOT_STATUS_KEY }, update: { value }, create: { key: BOT_STATUS_KEY, value } });
}

async function countServers(client: Client): Promise<number> {
  try {
    const perShard = await client.shard?.fetchClientValues('guilds.cache.size');
    if (perShard) return (perShard as number[]).reduce((total, size) => total + size, 0);
  } catch {
    // Des shards démarrent encore : le compte local en attendant le prochain tour.
  }
  return client.guilds.cache.size;
}

async function resolvePresence(client: Client, context: PresenceContext): Promise<PresenceData> {
  // Le bot perso d'un serveur (`cb-<serveur>`) suit sa page Identité.
  if (context.slug.startsWith('cb-')) {
    const config = await prisma.customBotConfig.findUnique({ where: { guildId: context.slug.slice(3) } });
    if (config) return presenceFrom(config);
  }
  const settings = context.isDefault ? await loadBotStatus() : DEFAULT_BOT_STATUS;
  const needsServers = settings.entries.some((entry) => entry.text.includes('{servers}'));
  const presence = presenceAt(settings, Date.now(), {
    version: context.version,
    servers: needsServers ? String(await countServers(client)) : '',
  });
  if (!context.isDefault && presence.activities[0]) presence.activities[0].name = `${context.brandName} | ${presence.activities[0].name}`;
  return presence;
}

export function startBotPresence(client: Client<true>, context: PresenceContext): void {
  let applied = '';
  const apply = async (force = false) => {
    try {
      const presence = await resolvePresence(client, context);
      const next = JSON.stringify(presence);
      // Discord limite les changements de statut : rien à envoyer s'il n'a pas bougé.
      if (!force && next === applied) return;
      client.user.setPresence(presence);
      applied = next;
    } catch (err) {
      logger.warn('BotPresence', 'Statut non appliqué :', err);
    }
  };

  client.on(Events.ShardReady, () => void apply(true));
  client.on(Events.ShardResume, () => void apply(true));
  setInterval(() => void apply(), BOT_STATUS_MIN_INTERVAL * 1000).unref();
  void apply(true);
}
