/**
 * Option « retirer le nom Kotbo » (offre Plus, désactivée par défaut).
 *
 * Posée au niveau REST : tout ce qui part vers Discord y passe (messages,
 * réponses d'interaction, modals, webhooks), sans retoucher chaque appelant.
 * Non couverts : pièces jointes (transcriptions) et descriptions des commandes
 * slash, qui sont enregistrées pour tous les serveurs.
 */

import { REST } from 'discord.js';
import prisma from './db.js';
import { cache } from './cache.js';
import { logger } from './logger.js';
import { getClient } from './client.js';
import { getGuildContext } from './guildContext.js';
import { getGuildPlan } from '../services/system/planService.js';

const cacheKey = (guildId: string) => `guild:${guildId}:hidebranding`;

export async function isBrandingHidden(guildId: string | null | undefined): Promise<boolean> {
  if (!guildId) return false;
  try {
    const wanted = await cache.wrap(cacheKey(guildId), 30, async () => {
      const row = await prisma.guild.findUnique({ where: { id: guildId }, select: { hideBranding: true } });
      return row?.hideBranding ?? false;
    });
    // L'offre est relue à part : l'option tombe avec l'abonnement.
    return wanted && (await getGuildPlan(guildId)) !== 'FREE';
  } catch (err) {
    logger.warn('Branding', `Réglage illisible pour ${guildId}:`, err);
    return false;
  }
}

export const forgetBranding = (guildId: string) => cache.delete(cacheKey(guildId));

// Ni `@Kotbo`, ni `kotbo.fr`, ni `Kotbo-Bot` : seulement le nom écrit seul.
const NAME = /(?<![\w./@-])Kotbo(?![\w/-]|\.\w)/;
const LOGO = /(?:<a?:ktb_logo:\d+>|🔮(?=\s*Kotbo))\s*/g;

export function stripName(value: string, botName: string): string {
  return value
    .replace(LOGO, '')
    .replace(new RegExp(`${NAME.source}\\s*[·×|—–]\\s*`, 'g'), '')
    .replace(new RegExp(`\\s*[·×|—–]\\s*${NAME.source}`, 'g'), '')
    // « Kotbo Security Suite » : le nom préfixe un produit, il disparaît.
    .replace(new RegExp(`${NAME.source} (?=\\p{Lu})`, 'gu'), '')
    .replace(new RegExp(NAME.source, 'g'), botName);
}

const TEXT_KEYS = new Set(['content', 'title', 'description', 'label', 'placeholder', 'username', 'text']);

/** Copie nettoyée d'un corps de requête ; `custom_id`, URL et valeurs restent intacts. */
export function stripBody(body: unknown, botName: string, parent = ''): unknown {
  if (Array.isArray(body)) return body.map((item) => stripBody(item, botName, parent));
  if (!body || typeof body !== 'object' || Object.getPrototypeOf(body) !== Object.prototype) return body;
  const source = body as Record<string, unknown>;
  // Un webhook avec pseudo relaie le message d'un membre : son texte ne nous appartient pas.
  const relayed = typeof source.username === 'string';
  return Object.fromEntries(Object.entries(source).map(([key, value]) => {
    const isText = TEXT_KEYS.has(key)
      || (key === 'name' && (parent === 'fields' || parent === 'author'))
      || (key === 'value' && parent === 'fields');
    if (typeof value !== 'string') return [key, stripBody(value, botName, key)];
    return [key, isText && !(relayed && key === 'content') ? stripName(value, botName) : value];
  }));
}

function guildOfRoute(route: string): string | undefined {
  const [, kind, id] = route.split('/');
  if (kind === 'guilds') return id;
  if (kind === 'channels') {
    const channel = getClient().channels.cache.get(id!);
    if (channel && 'guildId' in channel && channel.guildId) return channel.guildId;
  }
  return getGuildContext()?.guildId;
}

function botNameIn(guildId: string): string {
  const name = getClient().guilds.cache.get(guildId)?.members.me?.displayName;
  return name && !/kotbo/i.test(name) ? name : 'Bot';
}

const originalRequest = REST.prototype.request;
REST.prototype.request = async function (this: REST, options) {
  const body = options.body;
  // Tri rapide : la quasi-totalité des requêtes n'ont rien à nettoyer.
  if (body && /Kotbo|ktb_logo/.test(JSON.stringify(body))) {
    let guildId: string | undefined;
    try {
      guildId = guildOfRoute(options.fullRoute);
    } catch {
      guildId = getGuildContext()?.guildId;
    }
    if (guildId && await isBrandingHidden(guildId)) {
      return originalRequest.call(this, { ...options, body: stripBody(body, botNameIn(guildId)) });
    }
  }
  return originalRequest.call(this, options);
};
