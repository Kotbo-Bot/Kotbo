import type { Client } from 'discord.js';
import { cache } from '../../utils/cache.js';
import { getCurrentInstance } from '../../utils/instanceContext.js';
import { RESPONSE_WINDOW_MS, responseTracker } from './conversationStatsService.js';
import { massPingTracker } from './massPingStatsService.js';

/**
 * Mesures encore ouvertes (conversations sans réponse, heure qui suit une
 * mention de masse), gardées dans Redis d'un arrêt au démarrage suivant.
 */
type OpenStats = {
  turns: ReturnType<typeof responseTracker.snapshot>;
  pings: ReturnType<typeof massPingTracker.snapshot>;
};

const keyOf = (client: Client) => `open-stats:${getCurrentInstance().slug}:${client.shard?.ids[0] ?? 0}`;

export async function saveOpenStats(client: Client): Promise<void> {
  const state: OpenStats = { turns: responseTracker.snapshot(), pings: massPingTracker.snapshot() };
  await cache.set(keyOf(client), state, RESPONSE_WINDOW_MS / 1000);
}

export async function restoreOpenStats(client: Client): Promise<void> {
  const state = await cache.get<OpenStats>(keyOf(client));
  if (!state) return;
  // Effacées d'abord : un plantage puis un redémarrage ne doivent pas les compter deux fois.
  await cache.delete(keyOf(client));
  responseTracker.restore(state.turns);
  massPingTracker.restore(state.pings);
}
