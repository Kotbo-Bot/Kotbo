/**
 * Temps de vocal partagé par paire de membres (collecte du Wrapped).
 *
 * Un relevé par minute des salons vocaux, plutôt qu'un suivi de sessions : rien
 * n'est à persister, un redémarrage ne perd que le tampon et ne recompte rien,
 * et chaque minute tombe d'elle-même dans le bon jour au passage de minuit.
 * Mêmes exclusions que les statistiques vocales (bots, module et collecte
 * coupés), plus le salon AFK.
 */
import type { Client } from 'discord.js';
import { logger } from '../../utils/logger.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { isInstanceBlocked } from '../system/instanceBlock.js';
import { trackVoiceTogether } from './analyticsService.js';

const SAMPLE_INTERVAL_MS = 60_000;

// shortcut: au-delà de 25 humains (scène, grand événement) le salon n'est pas compté, les paires
// croissant au carré pour un temps « partagé » qui n'en est plus un. Relever si un serveur le demande.
export const MAX_PAIRED_MEMBERS = 25;

export async function sampleVoiceCoPresence(client: Client): Promise<void> {
  for (const guild of client.guilds.cache.values()) {
    for (const channel of guild.channels.cache.values()) {
      if (!channel.isVoiceBased() || channel.id === guild.afkChannelId) continue;
      const humans = [...channel.members.values()].filter((member) => !member.user.bot).map((member) => member.id);
      if (humans.length < 2 || humans.length > MAX_PAIRED_MEMBERS) continue;
      if (!(await isModuleEnabled(guild.id, 'analytics'))) break;
      await trackVoiceTogether(guild.id, humans);
    }
  }
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startVoiceCoPresenceSampling(client: Client): void {
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    if (isInstanceBlocked()) return;
    void sampleVoiceCoPresence(client).catch((err) => logger.error('VoiceCoPresence', 'Relevé vocal impossible :', err));
  }, SAMPLE_INTERVAL_MS);
}
