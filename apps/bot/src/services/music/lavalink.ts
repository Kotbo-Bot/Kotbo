/**
 * Connexion aux nœuds Lavalink du module musique.
 *
 * Les nœuds sont lus dans `LAVALINK_NODES` (JSON) : ils peuvent tourner sur la
 * même machine ou ailleurs. Sans variable, la musique est simplement
 * indisponible et `/music` le dit, le reste du bot démarre normalement.
 */
import type { Client } from 'discord.js';
import { Connectors, Shoukaku, type NodeOption } from 'shoukaku';
import { logger } from '../../utils/logger.js';

let shoukaku: Shoukaku | null = null;

/** Lit et valide `LAVALINK_NODES` ; une entrée mal formée est ignorée, pas fatale. */
export function parseLavalinkNodes(raw: string | undefined): NodeOption[] {
  if (!raw?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    logger.error('Musique', 'LAVALINK_NODES n\'est pas un JSON valide : musique désactivée.');
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((node): NodeOption[] => {
    if (!node || typeof node !== 'object') return [];
    const { name, url, auth, secure } = node as Record<string, unknown>;
    if (typeof name !== 'string' || typeof url !== 'string' || typeof auth !== 'string') return [];
    return [{ name, url, auth, secure: secure === true }];
  });
}

/** À appeler avant `client.login` : le connecteur attend l'événement `clientReady`. */
export function initLavalink(client: Client): void {
  const nodes = parseLavalinkNodes(process.env.LAVALINK_NODES);
  if (nodes.length === 0) {
    logger.info('Musique', 'Aucun nœud Lavalink configuré : module musique inactif.');
    return;
  }
  shoukaku = new Shoukaku(new Connectors.DiscordJS(client), nodes, {
    // Un nœud qui tombe : les lecteurs basculent sur un autre nœud disponible.
    moveOnDisconnect: true,
    resume: true,
    resumeTimeout: 60,
    reconnectTries: 10,
    reconnectInterval: 5,
    restTimeout: 15,
  });
  shoukaku.on('ready', (name) => logger.success('Musique', `Nœud Lavalink « ${name} » connecté.`));
  shoukaku.on('error', (name, error) => logger.error('Musique', `Nœud Lavalink « ${name} » :`, error));
  shoukaku.on('close', (name, code, reason) => logger.warn('Musique', `Nœud « ${name} » fermé (${code}) ${reason}`));
}

/** Instance Shoukaku, ou null si la musique n'est pas configurée. */
export function getShoukaku(): Shoukaku | null {
  return shoukaku;
}
