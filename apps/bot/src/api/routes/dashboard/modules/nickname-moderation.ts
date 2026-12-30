import { Hono } from 'hono';
import type { Client } from 'discord.js';
/** Routes dashboard du module `nickname-moderation`. */
import { invalidateNicknameModerationCache } from '../../../../events/nicknameModeration.js';
import { cleanWordCategories } from '../../../../services/moderation/bannedWordsService.js';
import {
  RENAME_HISTORY_DAYS,
  canManageNicknames,
  renameSelectedMembers,
  restoreNickname,
  scanNicknames,
  type RestoreRefusal,
} from '../../../../services/moderation/nicknameRenameService.js';
import { NICKNAME_WHITELIST_MAX } from '../../../../services/moderation/nicknameModerationService.js';
import prisma from '../../../../utils/db.js';
import { logger } from '../../../../utils/logger.js';
import { broadcastDashboardStateChange, getGuildName, pushAudit } from '../../../shared.js';

import { auditUserOf, fail, guildRoute, readBody, send } from '../../../hono/dashboard/kit.js';

/** Membres montrés par l'aperçu, et renommés par appel : le dashboard enchaîne les lots. */
const SCAN_PREVIEW_MAX = 200;
const RENAME_BATCH_MAX = 10;
const RENAME_HISTORY_MAX = 100;

const NO_PERMISSION = 'Kotbo n\'a pas la permission « Gérer les pseudos » sur ce serveur';
const SCAN_UNAVAILABLE = 'Impossible de vérifier les pseudos pour le moment. Réessaie dans quelques instants';

const RESTORE_REFUSALS: Record<RestoreRefusal, { status: number; error: string }> = {
  NOT_FOUND: { status: 404, error: 'Renommage introuvable' },
  ALREADY_RESTORED: { status: 409, error: 'Ce pseudo a déjà été rendu' },
  MEMBER_GONE: { status: 404, error: 'Ce membre n\'est plus sur le serveur' },
  UNAVAILABLE: { status: 503, error: SCAN_UNAVAILABLE },
  DISCORD_REFUSED: { status: 409, error: 'Discord a refusé le changement de pseudo. Vérifie la permission « Gérer les pseudos » et la place du rôle de Kotbo' },
  NICKNAME_CHANGED: { status: 409, error: 'Ce membre a déjà changé de pseudo depuis' },
  PROFILE_CHANGED: { status: 409, error: 'Ce membre a changé de nom d\'affichage depuis, et le nouveau n\'est pas conforme non plus' },
  INVISIBLE: { status: 409, error: 'Un pseudo invisible ne peut pas être autorisé. Exempte le membre pour lui rendre son pseudo' },
  CUSTOM_WORD: { status: 409, error: 'Ce pseudo est exactement un de tes mots bannis. Retire d\'abord ce mot' },
  WHITELIST_FULL: { status: 409, error: 'La liste des pseudos autorisés est pleine' },
};

export function createNicknameModerationRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId';
  const gate = guildRoute(client);

  // La configuration est déjà en base : la règle native de Discord suit au
  // mieux, sans bloquer la réponse ni figer les boutons du dashboard.
  const syncNativeRule = (guildId: string): void => {
    void import('../../../../services/moderation/autoModService.js')
      .then(({ syncDiscordAutoModProfileRule }) => syncDiscordAutoModProfileRule(client, guildId))
      .catch((syncErr) => {
        logger.error('NicknameAPI', `Erreur lors de la synchronisation AutoMod Pseudos pour ${guildId}:`, syncErr);
      });
  };

  const auditNicknames = (guildId: string, user: string, action: string, details: string) => pushAudit(guildId, {
    user,
    action,
    context: getGuildName(client, guildId),
    module: 'Modération des pseudos',
    eventType: 'Manuel',
    details,
    channelId: null,
  });

  router.get(`${base}/nickname-moderation`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        select: {
          autoNicknameModerationEnabled: true,
          nicknameModerationWhitelist: true,
          nicknameModerationBypass: true,
          nickModOnJoin: true,
          nickModOnUpdate: true,
          nickModCheckInvisible: true,
          nickModCheckGlobal: true,
          nickModCheckCustom: true,
          nickModDisabledCategories: true,
          nickModDiscordAutoModSync: true,
        },
      }).catch(async (dbErr) => {
        logger.warn('NicknameAPI', 'Failed to fetch bypass list, retrying without it:', dbErr);
        return prisma.guild.findUnique({
          where: { id: guildId },
          select: {
            autoNicknameModerationEnabled: true,
            nicknameModerationWhitelist: true,
          },
        });
      });
      if (!guild) {
        return send(c, { error: 'Serveur introuvable' }, 404);
      }
      // Le repli ci-dessus ne selectionne que deux colonnes (base pas encore
      // migree) : les autres sont donc optionnelles a la lecture.
      const nickConfig = guild as typeof guild & Partial<{
        nicknameModerationBypass: string[];
        nickModOnJoin: boolean;
        nickModOnUpdate: boolean;
        nickModCheckInvisible: boolean;
        nickModCheckGlobal: boolean;
        nickModCheckCustom: boolean;
        nickModDisabledCategories: string[];
        nickModDiscordAutoModSync: boolean;
      }>;
      return send(c, {
        enabled: guild.autoNicknameModerationEnabled,
        whitelist: guild.nicknameModerationWhitelist,
        bypass: nickConfig.nicknameModerationBypass ?? [],
        onJoin: nickConfig.nickModOnJoin ?? true,
        onUpdate: nickConfig.nickModOnUpdate ?? true,
        checkInvisible: nickConfig.nickModCheckInvisible ?? true,
        checkGlobal: nickConfig.nickModCheckGlobal ?? true,
        checkCustom: nickConfig.nickModCheckCustom ?? true,
        disabledCategories: nickConfig.nickModDisabledCategories ?? [],
        discordAutoModSync: nickConfig.nickModDiscordAutoModSync ?? false,
      });
    } catch (err) {
      logger.error('NicknameAPI', 'GET nickname-moderation error:', err);
      return fail(c, err, 'Erreur lors de la récupération de la configuration', 'NicknameAPI');
    }
  });

  router.patch(`${base}/nickname-moderation`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const auditUser = auditUserOf(c);
    try {
      const body = await readBody<{ enabled?: boolean; whitelist?: string[]; bypass?: string[]; onJoin?: boolean; onUpdate?: boolean; checkInvisible?: boolean; checkGlobal?: boolean; checkCustom?: boolean; disabledCategories?: string[]; discordAutoModSync?: boolean }>(c);

      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return send(c, { error: 'Payload invalide' }, 400);
      }

      const allowedFields = new Set([
        'enabled',
        'whitelist',
        'bypass',
        'onJoin',
        'onUpdate',
        'checkInvisible',
        'checkGlobal',
        'checkCustom',
        'disabledCategories',
        'discordAutoModSync',
      ]);
      const unknownFields = Object.keys(body).filter((key) => !allowedFields.has(key));
      if (unknownFields.length > 0) {
        return send(c, { error: `Champs inconnus : ${unknownFields.join(', ')}` }, 400);
      }

      const updateData: Record<string, unknown> = {};
      if (body && Object.prototype.hasOwnProperty.call(body, 'enabled')) {
        if (typeof body.enabled !== 'boolean') {
          return send(c, { error: 'Le champ enabled doit être un booléen' }, 400);
        }
        updateData.autoNicknameModerationEnabled = body.enabled;
      }
      // Toggles granulaires
      const toggleFields = [
        { key: 'onJoin', dbKey: 'nickModOnJoin' },
        { key: 'onUpdate', dbKey: 'nickModOnUpdate' },
        { key: 'checkInvisible', dbKey: 'nickModCheckInvisible' },
        { key: 'checkGlobal', dbKey: 'nickModCheckGlobal' },
        { key: 'checkCustom', dbKey: 'nickModCheckCustom' },
        { key: 'discordAutoModSync', dbKey: 'nickModDiscordAutoModSync' },
      ] as const;
      for (const { key, dbKey } of toggleFields) {
        if (body && Object.prototype.hasOwnProperty.call(body, key)) {
          if (typeof body[key] !== 'boolean') {
            return send(c, { error: `Le champ ${key} doit être un booléen` }, 400);
          }
          updateData[dbKey] = body[key];
        }
      }
      if (Object.prototype.hasOwnProperty.call(body, 'disabledCategories')) {
        if (!Array.isArray(body.disabledCategories) || body.disabledCategories.some(item => typeof item !== 'string')) {
          return send(c, { error: 'Format disabledCategories invalide (doit être un tableau de chaînes)' }, 400);
        }
        updateData.nickModDisabledCategories = cleanWordCategories(body.disabledCategories);
      }
      if (body && Object.prototype.hasOwnProperty.call(body, 'whitelist')) {
        if (!Array.isArray(body.whitelist) || body.whitelist.some(item => typeof item !== 'string')) {
          return send(c, { error: 'Format whitelist invalide (doit être un tableau de chaînes)' }, 400);
        }
        const cleanedWhitelist = [...new Set(body.whitelist.map((w: string) => w.trim().toLowerCase()).filter(Boolean))];
        if (cleanedWhitelist.length > NICKNAME_WHITELIST_MAX) {
          return send(c, { error: 'La whitelist ne peut pas contenir plus de 250 pseudos' }, 400);
        }
        if (cleanedWhitelist.some(w => w.length > 32)) {
          return send(c, { error: 'Les pseudos autorisés ne peuvent pas dépasser 32 caractères' }, 400);
        }
        updateData.nicknameModerationWhitelist = cleanedWhitelist;
      }
      if (body && Object.prototype.hasOwnProperty.call(body, 'bypass')) {
        if (!Array.isArray(body.bypass) || body.bypass.some(item => typeof item !== 'string')) {
          return send(c, { error: 'Format bypass invalide (doit être un tableau de chaînes)' }, 400);
        }
        const cleanedBypass = [...new Set(body.bypass.map((id: string) => id.trim()).filter(Boolean))];
        if (cleanedBypass.length > 250) {
          return send(c, { error: 'La liste des membres exemptés ne peut pas contenir plus de 250 IDs' }, 400);
        }
        if (cleanedBypass.some(id => !/^\d{17,20}$/.test(id))) {
          return send(c, { error: 'Format bypass invalide : certains IDs sont incorrects (doivent être de 17 à 20 chiffres)' }, 400);
        }
        updateData.nicknameModerationBypass = cleanedBypass;
      }

      if (Object.keys(updateData).length === 0) {
        return send(c, { error: 'Payload invalide - aucun champ à mettre à jour fourni' }, 400);
      }

      if (updateData.nicknameModerationWhitelist) {
        const activeBannedWords = await prisma.bannedWord.findMany({
          where: {
            guildId,
            enabled: true,
          },
          select: { word: true },
        });
        const bannedSet = new Set(
          activeBannedWords.map((b) => b.word.trim().toLowerCase())
        );

        const whitelistToCheck = (updateData.nicknameModerationWhitelist ?? []) as string[];
        const invalidItems = whitelistToCheck.filter((item) => bannedSet.has(item));
        if (invalidItems.length > 0) {
          return send(c, {
            error: `Impossible d'autoriser ces pseudos car ils font partie de la liste des mots bannis personnalisés : ${invalidItems.join(', ')}`,
          }, 400);
        }
      }

      await prisma.guild.update({
        where: { id: guildId },
        data: updateData,
      });

      invalidateNicknameModerationCache(guildId);

      syncNativeRule(guildId);

      await auditNicknames(guildId, auditUser, 'Mise à jour modération pseudos', `Modifications appliquées: ${Object.keys(updateData).join(', ')}`);

      broadcastDashboardStateChange(guildId, 'nickname_moderation_updated');

      return send(c, { ok: true });
    } catch (err) {
      logger.error('NicknameAPI', 'PATCH nickname-moderation error:', err);
      return fail(c, err, 'Erreur lors de la mise à jour', 'NicknameAPI');
    }
  });

  // Aperçu : qui serait renommé, et pourquoi. Ne change rien.
  router.post(`${base}/nickname-moderation/scan`, ...gate, async (c) => {
    const guild = client.guilds.cache.get(c.req.param('guildId'));
    if (!guild) return send(c, { error: 'Kotbo n\'est pas sur ce serveur' }, 404);
    try {
      if (!(await canManageNicknames(guild))) return send(c, { error: NO_PERMISSION }, 409);
      const scan = await scanNicknames(guild);
      if (!scan) return send(c, { error: SCAN_UNAVAILABLE }, 503);
      return send(c, {
        scanned: scan.scannedCount,
        skipped: scan.skippedCount,
        total: scan.findings.length,
        matches: scan.findings.slice(0, SCAN_PREVIEW_MAX).map(({ member, name, word }) => ({
          userId: member.id,
          username: member.user.username,
          avatarUrl: member.displayAvatarURL({ size: 64 }),
          name,
          word,
        })),
      });
    } catch (err) {
      return fail(c, err, SCAN_UNAVAILABLE, 'NicknameAPI');
    }
  });

  router.post(`${base}/nickname-moderation/scan/apply`, ...gate, async (c) => {
    const guild = client.guilds.cache.get(c.req.param('guildId'));
    if (!guild) return send(c, { error: 'Kotbo n\'est pas sur ce serveur' }, 404);
    try {
      const body = await readBody<{ userIds?: unknown }>(c);
      const userIds = Array.isArray(body?.userIds) ? [...new Set(body.userIds)] : [];
      if (userIds.length === 0 || userIds.length > RENAME_BATCH_MAX || !userIds.every((id): id is string => typeof id === 'string' && /^\d{17,20}$/.test(id))) {
        return send(c, { error: 'Liste de membres invalide' }, 400);
      }
      if (!(await canManageNicknames(guild))) return send(c, { error: NO_PERMISSION }, 409);
      const outcome = await renameSelectedMembers(guild, userIds);
      if (!outcome) return send(c, { error: SCAN_UNAVAILABLE }, 503);
      if (outcome.renamed > 0) {
        await auditNicknames(guild.id, auditUserOf(c), 'Renommage depuis l\'aperçu des pseudos', `${outcome.renamed} membre(s) renommé(s)`);
      }
      return send(c, outcome);
    } catch (err) {
      return fail(c, err, 'Erreur lors du renommage des membres', 'NicknameAPI');
    }
  });

  router.get(`${base}/nickname-moderation/renames`, ...gate, async (c) => {
    try {
      const renames = await prisma.nicknameRename.findMany({
        where: { guildId: c.req.param('guildId') },
        orderBy: { createdAt: 'desc' },
        take: RENAME_HISTORY_MAX,
        select: { id: true, userId: true, originalName: true, word: true, source: true, createdAt: true, restoredAt: true },
      });
      return send(c, { renames, keptDays: RENAME_HISTORY_DAYS });
    } catch (err) {
      return fail(c, err, 'Erreur lors de la lecture de l\'historique des pseudos', 'NicknameAPI');
    }
  });

  router.post(`${base}/nickname-moderation/renames/:renameId/restore`, ...gate, async (c) => {
    const guild = client.guilds.cache.get(c.req.param('guildId'));
    if (!guild) return send(c, { error: 'Kotbo n\'est pas sur ce serveur' }, 404);
    try {
      const outcome = await restoreNickname(guild, c.req.param('renameId'), c.var.dashboardUser.userId);
      if (!outcome.ok) {
        const { status, error } = RESTORE_REFUSALS[outcome.reason];
        return send(c, { error }, status);
      }
      if (outcome.authorized) syncNativeRule(guild.id);
      await auditNicknames(guild.id, auditUserOf(c), 'Pseudo rendu à un membre', `Pseudo "${outcome.name}" rendu à ${outcome.userId}${outcome.authorized ? ' et ajouté aux pseudos autorisés' : ''}`);
      broadcastDashboardStateChange(guild.id, 'nickname_moderation_updated');
      return send(c, { ok: true, authorized: outcome.authorized });
    } catch (err) {
      return fail(c, err, 'Erreur lors du retour au pseudo d\'origine', 'NicknameAPI');
    }
  });

  return router;
}

