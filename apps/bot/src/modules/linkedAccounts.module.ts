/**
 * Comptes liés : levée groupée, sanction à l'arrivée, mode Piège et « un seul
 * compte par personne ».
 *
 * Pas d'interrupteur de module ici : c'est de la sécurité, chaque comportement
 * a son propre réglage (cf. linkedSanctionSettings).
 */

import { SanctionType } from '@prisma/client';
import type { Client } from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import { enforceGroupSanction, enforceOneAccount, liftGroupOf } from '../services/moderation/linkedSanctionService.js';
import { resolveGuildLocale } from '../utils/i18n.js';
import * as m from '../lib/paraglide/messages.js';
import { logger } from '../utils/logger.js';

const MODULE_NAME = 'linked-accounts';

export function registerLinkedAccountsBusSubscribers(client: Client): void {
  // Lever une sanction de groupe sur un compte la lève sur tous : débannissement
  // ou timeout retiré, quel que soit le chemin (commande, casier, dashboard, Discord).
  kotboEventBus.subscribe('sanction:revoked', async (payload) => {
    const types = payload.type === 'UNBAN'
      ? [SanctionType.BAN, SanctionType.TEMP_BAN]
      : payload.type === 'UNTIMEOUT' ? [SanctionType.TIMEOUT] : null;
    if (!types) return;
    const locale = await resolveGuildLocale(payload.guildId);
    await liftGroupOf(client, payload.guildId, payload.targetId, types, m.ls_lift_note({}, { locale }))
      .catch((error) => logger.warn('LinkedSanctions', `Levée groupée impossible: ${String(error)}`));
  }, MODULE_NAME);

  kotboEventBus.subscribe('member:join', async (payload) => {
    if (payload.isBot) return;
    const guild = client.guilds.cache.get(payload.guildId);
    const member = guild?.members.cache.get(payload.userId) ?? (await guild?.members.fetch(payload.userId).catch(() => null));
    if (!member) return;
    const sanctioned = await enforceGroupSanction(member, 'join').catch(() => null);
    if (!sanctioned) await enforceOneAccount(member).catch(() => null);
  }, MODULE_NAME);

  kotboEventBus.subscribe('message:new', async (payload) => {
    if (payload.isBot || !payload.guildId) return;
    const member = client.guilds.cache.get(payload.guildId)?.members.cache.get(payload.authorId);
    if (!member) return;
    await enforceGroupSanction(member, 'message').catch(() => null);
  }, MODULE_NAME);
}
