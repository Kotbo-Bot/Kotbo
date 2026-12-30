/** Outils MCP - write members new (permission WRITE_MEMBERS). */
import { adminDeleteShopItem } from '../../../services/features/economyService.js';
import { clearWidgetForUser, pushWidgetForUser, refreshAllStaffWidgets } from '../../../services/integrations/widgetService.js';
import { guardAdminGrant, roleGrantsAdministrator } from '../../../services/moderation/adminLockService.js';
import { invalidateNicknameModerationCache } from '../../../events/nicknameModeration.js';
import { GLOBAL_WORD_CATEGORIES, cleanWordCategories } from '../../../services/moderation/bannedWordsService.js';
import { invalidateLevelConfigCache } from '../../../services/progression/levelingService.js';
import { createXpBoost, stopOrDeleteXpBoost } from '../../../services/progression/xpBoostService.js';
import { generateAllStaffEvaluations, generateStaffEvaluation, updateEvaluationNote } from '../../../services/staff/staffEvaluationService.js';
import { updateCallPermissionConfig } from '../../../services/staff/staffLeadershipService.js';
import { addStaffMember, removeStaffMember } from '../../../services/staff/staffManagementService.js';
import prisma from '../../../utils/db.js';
import { PermissionFlagsBits } from 'discord.js';
import { z } from 'zod';
import { APPROVAL_ID_DESCRIPTION, elevationRefusal, gainedElevatedPermissions } from '../elevatedPermissions.js';
import { staffGradeRefusal } from '../staffGradeApproval.js';
import { downloadPublicFile } from '../../../services/studio/studioExtras.js';
import { type McpToolContext, SNOWFLAKE, err, ok, resolveMember, toolError } from '../toolkit.js';

import { RPG_ITEM_RARITIES, RPG_ITEM_TYPES, type RpgItemPayload } from '@kotbo/contracts';
import { saveGuildShopItem } from '../../../services/features/rpg/rpgShopItemService.js';
import { ANNOUNCE_MODE_VALUES, updateEconomySettings } from '../../../services/features/rpg/rpgEconomyConfigService.js';
import { XP_BOOST_MAX_DAYS, XP_BOOST_MAX_MULTIPLIER, XP_BOOST_MIN_MULTIPLIER, parseXpBoostInput, type XpBoostError, DAILY_COOLDOWN_HOURS_RANGE, ECONOMY_REWARD_RANGE, RPG_RULE_RANGES, WORK_COOLDOWN_MINUTES_RANGE, WORK_LEVEL_BONUS_RANGE, WORK_XP_RANGE, type RpgRuleKey } from '@kotbo/shared';
import { RAID_TEAM_MODES } from '../../../services/features/rpg/rpgRaidPolicy.js';
import { FIRST_KILL_ANNOUNCE_MODES } from '../../../services/features/rpg/rpgBestiaryPolicy.js';
import { setGamblingState } from '../../../services/features/gamblingCommandsService.js';
import { GAMBLING_COMMANDS, type GamblingCommand } from '../../../utils/commandAccess.js';
import { CELL_ROLE_REFUSAL, cellRoleIds } from '../../../services/staff/wellbeingRoles.js';

const nonNegative = z.number().int().min(0);
const announceMode = z.enum(ANNOUNCE_MODE_VALUES);

const rewardAmount = z.number().int().min(ECONOMY_REWARD_RANGE.min).max(ECONOMY_REWARD_RANGE.max);
const rpgRule = (key: RpgRuleKey, description: string) =>
  z.number().int().min(RPG_RULE_RANGES[key].min).max(RPG_RULE_RANGES[key].max).describe(description);

/** Mêmes noms et mêmes bornes de saisie que la page Économie du dashboard. */
const economySettingsSchema = z.object({
  enabled: z.boolean(),
  rpgEnabled: z.boolean(),
  guildsEnabled: z.boolean(),
  shopEnabled: z.boolean(),
  currencyName: z.string().min(1),
  currencyEmoji: z.string().min(1),
  currencyIcon: z.string().nullable(),
  dailyRewardMin: rewardAmount,
  dailyRewardMax: rewardAmount,
  dailyCooldownHour: z.number().int().min(DAILY_COOLDOWN_HOURS_RANGE.min).max(DAILY_COOLDOWN_HOURS_RANGE.max).describe('Délai entre deux /daily, en heures'),
  workRewardMin: rewardAmount.describe('Salaire minimal de /travailler, avant le bonus de niveau'),
  workRewardMax: rewardAmount.describe('Salaire maximal de /travailler, avant le bonus de niveau'),
  workLevelBonus: z.number().int().min(WORK_LEVEL_BONUS_RANGE.min).max(WORK_LEVEL_BONUS_RANGE.max).describe('Pièces ajoutées au salaire par niveau RPG du membre'),
  workCooldownMin: z.number().int().min(WORK_COOLDOWN_MINUTES_RANGE.min).max(WORK_COOLDOWN_MINUTES_RANGE.max).describe('Délai entre deux /travailler, en minutes'),
  workXpReward: z.number().int().min(WORK_XP_RANGE.min).max(WORK_XP_RANGE.max).describe('XP RPG gagnée à chaque /travailler'),
  adventureCooldownMin: nonNegative,
  fightCooldownSec: nonNegative.describe('Délai entre deux combats de monstres, en secondes (0 = aucun)'),
  bossCooldownMin: nonNegative.describe('Délai entre deux boss, même différents, en minutes (0 = enchaînement libre)'),
  huntEnergyPercent: z.number().int().min(100).max(500).describe("Énergie d'une traque, en % d'un combat ordinaire (100 = même coût)"),
  huntCooldownPercent: z.number().int().min(100).max(1000).describe("Délai après une traque, en % du délai de combat (100 = même délai)"),
  arenaEnabled: z.boolean().describe("Arène PvP ouverte ; fermée, elle disparaît du menu du RPG"),
  arenaMinLevel: rpgRule('arenaMinLevel', "Niveau minimum pour lancer un duel d'arène ou y être choisi"),
  arenaEnergyCost: rpgRule('arenaEnergyCost', "Énergie dépensée par duel d'arène (0 = gratuit)"),
  arenaCooldownMin: rpgRule('arenaCooldownMin', 'Attente entre deux duels, en minutes (0 = aucune)'),
  reclassCost: rpgRule('reclassCost', 'Prix d\'un changement de classe (le premier choix reste gratuit)'),
  respecCost: rpgRule('respecCost', "Prix d'une remise à zéro de l'arbre de compétences"),
  disenchantCost: rpgRule('disenchantCost', "Prix du retrait d'un enchantement"),
  classUnlockLevel: rpgRule('classUnlockLevel', "Niveau du choix de classe, qui ouvre aussi l'arbre de compétences"),
  statPointsPerLevel: rpgRule('statPointsPerLevel', 'Points de statistiques par niveau gagné (sans effet rétroactif)'),
  dailyStreakEarlyStepPct: rpgRule('dailyStreakEarlyStepPct', 'Série de récompenses journalières : majoration ajoutée chaque jour au début, en %'),
  dailyStreakEarlyDays: rpgRule('dailyStreakEarlyDays', 'Série : nombre de jours, après le premier, qui rapportent le gros palier'),
  dailyStreakLateStepPct: rpgRule('dailyStreakLateStepPct', 'Série : majoration ajoutée chaque jour ensuite, en %'),
  dailyStreakMaxBonusPct: rpgRule('dailyStreakMaxBonusPct', 'Série : majoration maximale, en % (0 = pas de série)'),
  firstWinBonusPct: rpgRule('firstWinBonusPct', 'Majoration de la première victoire du jour, en % (0 = retirée)'),
  dungeonIdleTimeoutMin: rpgRule('dungeonIdleTimeoutMin', "Inactivité en donjon au-delà de laquelle la partie est perdue, en minutes"),
  dungeonsPerGuildMax: rpgRule('dungeonsPerGuildMax', 'Nombre de donjons du serveur (20 au plus, limite de Discord)'),
  raidEqualSharePct: rpgRule('raidEqualSharePct', "Part des récompenses d'une équipe de raid versée à parts égales, en % (le reste suit les dégâts)"),
  fishWeightCommon: rpgRule('fishWeightCommon', 'Poids de tirage des poissons communs (0 = ne sortent plus)'),
  fishWeightUncommon: rpgRule('fishWeightUncommon', 'Poids de tirage des poissons peu communs'),
  fishWeightRare: rpgRule('fishWeightRare', 'Poids de tirage des poissons rares'),
  fishWeightEpic: rpgRule('fishWeightEpic', 'Poids de tirage des poissons épiques'),
  fishWeightLegendary: rpgRule('fishWeightLegendary', 'Poids de tirage des poissons légendaires'),
  campaignEnabled: z.boolean().describe('Campagne ouverte ; fermée, elle disparaît du menu du RPG et cesse d\'avancer'),
  campaignRewardPct: rpgRule('campaignRewardPct', 'Pièces et XP de la campagne, en % des valeurs d\'origine (les objets restent remis)'),
  campaignTargetPct: rpgRule('campaignTargetPct', 'Objectifs comptés de la campagne, en % des valeurs d\'origine (le niveau à atteindre ne change pas)'),
  villageEnabled: z.boolean().describe('Village de guilde ouvert ; fermé, il n\'accorde plus aucun avantage et disparaît du RPG'),
  guildBuildingCostPct: rpgRule('guildBuildingCostPct', 'Coût des paliers des bâtiments de guilde, en % des valeurs d\'origine'),
  guildShopDiscountCapPct: rpgRule('guildShopDiscountCapPct', 'Plafond de la remise boutique du village, en %'),
  guildForgeSuccessCapPct: rpgRule('guildForgeSuccessCapPct', 'Plafond du bonus de réussite à la forge du village, en %'),
  guildXpBonusCapPct: rpgRule('guildXpBonusCapPct', 'Plafond du bonus d\'XP de combat du village, en %'),
  guildCoinBonusCapPct: rpgRule('guildCoinBonusCapPct', 'Plafond du bonus de pièces de combat du village, en %'),
  firstKillAnnounce: z.enum(FIRST_KILL_ANNOUNCE_MODES).describe("Annonce du premier vainqueur : NONE, BOSSES (boss et donjons) ou ALL. Seules les premières victoires qui versent une prime sont annoncées"),
  firstKillChannelId: z.string().nullable().describe("Salon d'annonce du premier vainqueur"),
  maxEnergy: z.number().int().min(1),
  energyRecoveryPerHour: nonNegative,
  maxBetAmount: nonNegative,
  maxDailyBets: nonNegative,
  maxTransferAmount: nonNegative,
  transferCooldownMin: nonNegative,
  marketplaceTaxPercent: z.number().int().min(0).max(50).describe("Taxe de l'hôtel des ventes, en % du prix retenu au vendeur (0 à 50)"),
  blackMarketEnabled: z.boolean(),
  blackMarketIntervalDays: nonNegative,
  blackMarketDurationMin: nonNegative,
  blackMarketOfferCount: nonNegative,
  blackMarketMaxQuantity: nonNegative,
  blackMarketDiscountMin: nonNegative,
  blackMarketDiscountMax: nonNegative,
  blackMarketAnnounce: announceMode,
  blackMarketChannelId: z.string().nullable(),
  blackMarketRoleId: z.string().nullable(),
  clanPointsFromRpg: z.boolean(),
  raidEnabled: z.boolean(),
  raidAutoSchedule: z.boolean(),
  raidTeamMode: z.enum(RAID_TEAM_MODES),
  raidBossName: z.string().nullable(),
  raidHealthPerMember: nonNegative,
  raidHealthFloor: nonNegative,
  raidHealthCap: nonNegative,
  raidAssaultsPerMember: nonNegative,
  raidBoughtAssaultsMax: nonNegative,
  raidConsolationShare: nonNegative,
  raidEnergyCost: nonNegative,
  raidWeekday: z.number().int().min(0).max(6),
  raidHour: z.number().int().min(0).max(23),
  raidDurationHours: nonNegative,
  raidXpReward: nonNegative,
  raidCoinReward: nonNegative,
  raidClanPoints: nonNegative,
  raidAnnounce: announceMode,
  raidChannelId: z.string().nullable(),
  raidRoleId: z.string().nullable(),
}).partial();

/** Couleurs du style holographique de Discord (valeurs fixes imposées par l'API). */
const HOLOGRAPHIC = { primaryColor: 11127295, secondaryColor: 16759788, tertiaryColor: 16761760 } as const;

const ROLE_STYLE_SCHEMA = {
  gradient_end_color: z.string().regex(/^#?[0-9a-fA-F]{6}$/).optional().describe("Couleur d'arrivée du dégradé (hex). Combinée à `color` (départ). Serveur boost niveau 3."),
  holographic: z.boolean().optional().describe('Style holographique (remplace les couleurs). Serveur boost niveau 3.'),
  icon_url: z.string().url().startsWith('https://').optional().describe("Icône du rôle : URL https d'une image. Serveur boost niveau 2."),
  unicode_emoji: z.string().max(32).optional().describe('Icône du rôle : emoji Unicode (alternative à icon_url).'),
};

type RoleStyleInput = { color?: string; gradient_end_color?: string; holographic?: boolean; icon_url?: string; unicode_emoji?: string };

const ROLE_ICON_MAX_BYTES = 256 * 1024;

/** Options discord.js du style d'un rôle ; undefined pour ce qui n'est pas demandé. */
async function roleStyleOptions(input: RoleStyleInput) {
  const colors = input.holographic
    ? { ...HOLOGRAPHIC }
    : input.gradient_end_color
      ? { primaryColor: (input.color ?? '#99AAB5') as `#${string}`, secondaryColor: (input.gradient_end_color.startsWith('#') ? input.gradient_end_color : `#${input.gradient_end_color}`) as `#${string}` }
      : undefined;
  return {
    ...(colors ? { colors } : {}),
    ...(input.icon_url ? { icon: await downloadPublicFile(input.icon_url, ROLE_ICON_MAX_BYTES) } : {}),
    ...(input.unicode_emoji ? { unicodeEmoji: input.unicode_emoji } : {}),
  };
}

const XP_BOOST_MCP_ERRORS: Record<XpBoostError, string> = {
  BAD_MULTIPLIER: `Multiplicateur hors bornes (${XP_BOOST_MIN_MULTIPLIER} à ${XP_BOOST_MAX_MULTIPLIER})`,
  BAD_PERIOD: 'La fin du boost doit suivre son début',
  TOO_LONG: `Un boost dure au plus ${XP_BOOST_MAX_DAYS} jours`,
};

export function registerWriteMembersNewTools(ctx: McpToolContext) {
  const { server, guildId, client, shouldRegister, guard, audit, toolMeta } = ctx;

  // ── WRITE_MEMBERS (NEW) ────────────────────────────────────────────────────
  if (shouldRegister('WRITE_MEMBERS')) {
    // 1. rename_member
    server.registerTool(
      'rename_member',
      {
        description: 'Renomme (change le pseudo) d\'un membre sur le serveur Discord.',
        inputSchema: {
          member: z.string().describe('Nom, mention ou ID du membre'),
          nickname: z.string().describe('Le nouveau pseudo (vide pour réinitialiser)'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ member, nickname, key_name }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        const guild = client.guilds.cache.get(guildId);
        const discordMember = await guild?.members.fetch(resolved.userId).catch(() => null);
        if (!discordMember) return err('Membre introuvable sur le serveur Discord');

        try {
          await discordMember.setNickname(nickname || null, `Renommé via MCP par l'IA`);
          await audit(key_name, 'Modification pseudo MCP', resolved.label, `Pseudo appliqué: "${nickname || '(pseudo réinitialisé)'}"`);
          return ok({ ok: true, userId: resolved.userId, nickname: nickname || null });
        } catch (e) {
          return toolError(e, 'Impossible de renommer le membre');
        }
      })
    );

    // 2. manage_member_roles
    server.registerTool(
      'manage_member_roles',
      {
        description: 'Attribue ou retire des rôles Discord en masse pour un membre.',
        inputSchema: {
          member: z.string().describe('Nom, mention ou ID du membre'),
          roles: z.array(z.string()).describe('Liste des rôles à attribuer ou retirer (nom ou ID)'),
          action: z.enum(['add', 'remove']).describe('Action à réaliser : ajouter ou retirer les rôles'),
          approval_id: z.string().optional().describe(APPROVAL_ID_DESCRIPTION),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ member, roles, action, approval_id, key_name }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        const guild = client.guilds.cache.get(guildId);
        const discordMember = await guild?.members.fetch(resolved.userId).catch(() => null);
        if (!discordMember) return err('Membre introuvable');

        const resolvedRoles = [];
        for (const rawRole of roles) {
          const rId = SNOWFLAKE.test(rawRole) ? rawRole : null;
          const role = rId ? guild?.roles.cache.get(rId) : guild?.roles.cache.find(r => r.name.toLowerCase() === rawRole.toLowerCase());
          if (role) resolvedRoles.push(role);
        }

        if (resolvedRoles.length === 0) return err('Aucun rôle valide trouvé');
        const cellRoles = await cellRoleIds(guildId);
        if (resolvedRoles.some((role) => cellRoles.has(role.id))) return err(CELL_ROLE_REFUSAL);

        try {
          if (action === 'add') {
            if (!guild) return err('Serveur Discord introuvable');

            const allowedRoles: typeof resolvedRoles = [];
            const pendingRequestIds: string[] = [];
            for (const role of resolvedRoles) {
              if (roleGrantsAdministrator(role.permissions.bitfield)) {
                const guardResult = await guardAdminGrant({
                  client,
                  guild,
                  actorId: null,
                  requestedVia: 'MCP',
                  type: 'MEMBER_ROLE_GRANT',
                  permissionBits: role.permissions.bitfield,
                  targetRoleId: role.id,
                  targetRoleName: role.name,
                  targetMemberId: resolved.userId,
                  requestReason: `via MCP (clé: ${key_name ?? 'agent'})`,
                });
                if (guardResult.blocked) {
                  pendingRequestIds.push(guardResult.requestId);
                  continue;
                }
              }
              allowedRoles.push(role);
            }

            const elevated = allowedRoles.filter((role) => gainedElevatedPermissions(discordMember.permissions.bitfield, role.permissions.bitfield).length > 0);
            const gained = gainedElevatedPermissions(discordMember.permissions.bitfield, elevated.reduce((bits, role) => bits | role.permissions.bitfield, 0n));
            const refusal = await elevationRefusal(guildId, approval_id, `manage_member_roles:${resolved.userId}:${elevated.map((role) => role.id).sort().join(',')}`, gained);
            if (refusal) {
              // Des demandes sont déjà parties pour les rôles Administrateur : les redemander en créerait d'autres.
              return pendingRequestIds.length > 0
                ? err(`${refusal.content.map((part) => (part.type === 'text' ? part.text : '')).join('')} Les rôles Administrateur attendent déjà leur validation : ne les remets pas dans l'appel.`)
                : refusal;
            }

            if (allowedRoles.length > 0) await discordMember.roles.add(allowedRoles);

            await audit(
              key_name,
              'Ajout rôles MCP',
              resolved.label,
              `Rôles ajoutés: ${allowedRoles.map(r => r.name).join(', ') || '(aucun)'}${pendingRequestIds.length > 0 ? ` | En attente d'approbation (Admin Lock): ${pendingRequestIds.length}` : ''}`
            );
            return ok({
              ok: true,
              userId: resolved.userId,
              roles: allowedRoles.map(r => ({ id: r.id, name: r.name })),
              ...(pendingRequestIds.length > 0
                ? { pendingApproval: { requestIds: pendingRequestIds, count: pendingRequestIds.length, message: "Certains rôles donnent ADMINISTRATOR : des demandes d'approbation ont été envoyées." } }
                : {}),
            });
          } else {
            await discordMember.roles.remove(resolvedRoles);
            await audit(key_name, 'Retrait rôles MCP', resolved.label, `Rôles modifiés: ${resolvedRoles.map(r => r.name).join(', ')}`);
            return ok({ ok: true, userId: resolved.userId, roles: resolvedRoles.map(r => ({ id: r.id, name: r.name })) });
          }
        } catch (e) {
          return toolError(e, "Erreur lors de l'assignation de rôles");
        }
      })
    );

    // 3. promote_staff / demote_staff
    server.registerTool(
      'promote_staff',
      {
        description: 'Ajoute un membre au staff de Kotbo en BDD et attribue ses rôles de modération.',
        inputSchema: {
          member: z.string().describe('Nom, mention ou ID du membre'),
          grade: z.string().describe('Grade global (ex: "Modérateur", "Administrateur", "Direction")'),
          display_name: z.string().optional().describe('Nom d\'affichage dans l\'organigramme staff'),
          approval_id: z.string().optional().describe(APPROVAL_ID_DESCRIPTION),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ member, grade, display_name, approval_id, key_name }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        const guild = client.guilds.cache.get(guildId);
        const discordMember = await guild?.members.fetch(resolved.userId).catch(() => null);
        if (!discordMember) return err('Membre introuvable sur Discord');

        try {
          const refusal = await staffGradeRefusal(ctx, { toolName: 'promote_staff', userId: resolved.userId, grade, approvalId: approval_id });
          if (refusal) return refusal;

          const staffRecord = await addStaffMember(
            guildId,
            resolved.userId,
            grade,
            discordMember.user.tag,
            discordMember.user.username,
            display_name || discordMember.displayName,
            discordMember.displayAvatarURL()
          );

          // Synchroniser les rôles Discord correspondants
          const { syncStaffDiscordRoles } = await import('../../../services/staff/staffManagementService.js');
          await syncStaffDiscordRoles(guildId, resolved.userId, grade).catch(() => null);

          await audit(key_name, 'Promotion Staff MCP', resolved.label, `Grade appliqué: ${grade}`);
          return ok({ ok: true, userId: resolved.userId, grade, staffId: staffRecord?.id ?? null });
        } catch (e) {
          return toolError(e, 'Erreur lors de la promotion staff');
        }
      })
    );

    server.registerTool(
      'demote_staff',
      {
        description: 'Retire un membre du staff de Kotbo en BDD et retire ses rôles de modération.',
        inputSchema: {
          member: z.string().describe('Nom, mention ou ID du membre'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ member, key_name }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        try {
          // removeStaffMember retire deja les roles Discord du staff (role de
          // base, role de test et roles de grade) : rien a synchroniser ensuite.
          await removeStaffMember(guildId, resolved.userId);

          await audit(key_name, 'Destitution Staff MCP', resolved.label, 'Membre retiré du staff');
          return ok({ ok: true, userId: resolved.userId });
        } catch (e) {
          return toolError(e, 'Erreur lors de la destitution staff');
        }
      })
    );

    server.registerTool(
      'generate_staff_evaluation',
      {
        description: 'Génère une évaluation de performance pour un ou tous les membres staff. Requiert WRITE_MEMBERS.',
        inputSchema: {
          member: z.string().optional().describe('Membre staff cible (nom, mention ou ID). Omis = tous les staff.'),
          period_days: z.number().int().min(7).max(365).default(30).describe('Période analysée en jours'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ member, period_days, key_name }) => {
        try {
          if (member) {
            const resolved = await resolveMember(guildId, member);
            if (!resolved.ok) return resolved.response;
            const evaluation = await generateStaffEvaluation(guildId, resolved.userId, period_days);
            await audit(key_name, 'Évaluation staff MCP', resolved.label, `Score: ${evaluation.overallScore}`);
            return ok({ ok: true, evaluation });
          }
          const evaluations = await generateAllStaffEvaluations(guildId, period_days);
          await audit(key_name, 'Évaluations staff MCP (batch)', '', `${evaluations.length} évaluation(s)`);
          return ok({ ok: true, count: evaluations.length, evaluations });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'update_staff_evaluation_note',
      {
        description: 'Ajoute ou met à jour la note manager sur une évaluation staff. Requiert WRITE_MEMBERS.',
        inputSchema: {
          evaluation_id: z.string().describe('ID de l\'évaluation'),
          manager_note: z.string().describe('Note du manager'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ evaluation_id, manager_note, key_name }) => {
        try {
          const existing = await prisma.staffEvaluation.findFirst({ where: { id: evaluation_id, guildId } });
          if (!existing) return err('Évaluation introuvable');
          const updated = await updateEvaluationNote(guildId, evaluation_id, manager_note);
          await audit(key_name, 'Note évaluation staff MCP', evaluation_id, manager_note.slice(0, 200));
          return ok({ ok: true, evaluation: updated });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'update_call_permission_config',
      {
        description: 'Configure qui peut planifier des appels staff (EVERYONE ou RESTRICTED par rôles/membres). Requiert WRITE_MEMBERS.',
        inputSchema: {
          mode: z.enum(['EVERYONE', 'RESTRICTED']).describe('Mode de permission'),
          allowed_role_ids: z.array(z.string()).optional().describe('Rôles autorisés (mode RESTRICTED)'),
          allowed_user_ids: z.array(z.string()).optional().describe('Membres autorisés (mode RESTRICTED)'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ mode, allowed_role_ids, allowed_user_ids, key_name }) => {
        try {
          const config = await updateCallPermissionConfig(guildId, {
            mode,
            allowedRoleIds: allowed_role_ids ?? [],
            allowedUserIds: allowed_user_ids ?? [],
          });
          await audit(key_name, 'Config permissions appels MCP', mode, `Rôles: ${config.allowedRoleIds.length}, Membres: ${config.allowedUserIds.length}`);
          return ok({ ok: true, config });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'activate_widget',
      {
        description: 'Active le widget Discord de profil staff pour un membre. Requiert WRITE_MEMBERS.',
        inputSchema: {
          member: z.string().describe('Membre staff (nom, mention ou ID)'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ member, key_name }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        try {
          await prisma.widgetSubscription.upsert({
            where: { guildId_userId: { guildId, userId: resolved.userId } },
            update: { enabled: true },
            create: { guildId, userId: resolved.userId, enabled: true },
          });
          const result = await pushWidgetForUser(guildId, resolved.userId);
          await audit(key_name, 'Activation widget MCP', resolved.label, result.ok ? 'OK' : 'Échec push');
          return ok({ ok: true, userId: resolved.userId, pushResult: result });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'deactivate_widget',
      {
        description: 'Désactive le widget Discord de profil staff pour un membre. Requiert WRITE_MEMBERS.',
        inputSchema: {
          member: z.string().describe('Membre staff (nom, mention ou ID)'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ member, key_name }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        try {
          await prisma.widgetSubscription.updateMany({
            where: { guildId, userId: resolved.userId },
            data: { enabled: false },
          });
          const result = await clearWidgetForUser(resolved.userId);
          await audit(key_name, 'Désactivation widget MCP', resolved.label, '');
          return ok({ ok: true, userId: resolved.userId, clearResult: result });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'refresh_widget',
      {
        description: 'Rafraîchit le widget Discord de profil staff pour un membre. Requiert WRITE_MEMBERS.',
        inputSchema: {
          member: z.string().describe('Membre staff (nom, mention ou ID)'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ member, key_name }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        try {
          const result = await pushWidgetForUser(guildId, resolved.userId);
          await audit(key_name, 'Refresh widget MCP', resolved.label, result.ok ? 'OK' : 'Échec');
          return ok({ ok: true, userId: resolved.userId, pushResult: result });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'refresh_all_widgets',
      {
        description: 'Rafraîchit les widgets Discord de tous les staff abonnés actifs du serveur. Requiert WRITE_MEMBERS.',
        inputSchema: {
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ key_name }) => {
        try {
          const result = await refreshAllStaffWidgets(guildId);
          await audit(key_name, 'Refresh widgets MCP (global)', guildId, `${result.success ?? 0} succès`);
          return ok({ ok: true, ...result });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 4. get_nickname_moderation_config / update_nickname_moderation_config
    server.registerTool(
      'update_nickname_moderation_config',
      {
        description: 'Met à jour la configuration de modération automatique de pseudos.',
        inputSchema: {
          enabled: z.boolean().optional(),
          on_join: z.boolean().optional(),
          on_update: z.boolean().optional(),
          check_invisible: z.boolean().optional(),
          check_global: z.boolean().optional(),
          check_custom: z.boolean().optional(),
          disabled_categories: z.array(z.enum(GLOBAL_WORD_CATEGORIES)).optional()
            .describe('Catégories de la liste globale à ne pas appliquer. Remplace la liste actuelle ; vide = tout appliquer.'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ enabled, on_join, on_update, check_invisible, check_global, check_custom, disabled_categories, key_name }) => {
        try {
          await prisma.guild.update({
            where: { id: guildId },
            data: {
              ...(enabled !== undefined ? { autoNicknameModerationEnabled: enabled } : {}),
              ...(on_join !== undefined ? { nickModOnJoin: on_join } : {}),
              ...(on_update !== undefined ? { nickModOnUpdate: on_update } : {}),
              ...(check_invisible !== undefined ? { nickModCheckInvisible: check_invisible } : {}),
              ...(check_global !== undefined ? { nickModCheckGlobal: check_global } : {}),
              ...(check_custom !== undefined ? { nickModCheckCustom: check_custom } : {}),
              ...(disabled_categories !== undefined ? { nickModDisabledCategories: cleanWordCategories(disabled_categories) } : {}),
            }
          });
          invalidateNicknameModerationCache(guildId);
          // Comme au dashboard : la règle native suit les réglages, sans bloquer la réponse.
          void import('../../../services/moderation/autoModService.js')
            .then(({ syncDiscordAutoModProfileRule }) => syncDiscordAutoModProfileRule(client, guildId))
            .catch(() => {});

          await audit(key_name, 'Configuration pseudos MCP', 'Mise à jour des paramètres de modération de pseudos', '');
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 5. add_blocked_nickname_word / remove_blocked_nickname_word
    server.registerTool(
      'add_blocked_nickname_word',
      {
        description: 'Ajoute un mot interdit/regex dans la blacklist de pseudos du serveur.',
        inputSchema: {
          word: z.string().describe('Le mot ou le motif regex interdit'),
          category: z.string().default('custom').describe('Catégorie du mot (ex: racist, toxic, custom)'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ word, category, key_name }) => {
        try {
          const bw = await prisma.bannedWord.create({
            data: {
              guildId,
              word,
              category,
              enabled: true
            }
          });

          await audit(key_name, 'Blacklist pseudos MCP', word, `Catégorie: ${category}`);
          return ok({ ok: true, wordId: bw.id, word });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'remove_blocked_nickname_word',
      {
        description: 'Supprime un mot de la blacklist de pseudos du serveur.',
        inputSchema: {
          word: z.string().describe('Le mot exact à enlever de la blacklist'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ word, key_name }) => {
        try {
          await prisma.bannedWord.deleteMany({
            where: { guildId, word }
          });

          await audit(key_name, 'Whitelist pseudos MCP', word, 'Retiré de la blacklist');
          return ok({ ok: true, word });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 6. run_nickname_rescan
    server.registerTool(
      'run_nickname_rescan',
      {
        description: 'Exécute un scan massif des pseudos des membres du serveur et renomme ceux non conformes.',
        inputSchema: {
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ key_name }) => {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return err('Serveur Discord introuvable');

        try {
          const { scanAndModeratePseudos } = await import('../../../services/moderation/nicknameModerationService.js');
          const scanRes = await scanAndModeratePseudos(guild);

          await audit(key_name, 'Rescan pseudos MCP', 'Scan manuel déclenché par l\'IA', `Scannés: ${scanRes.scannedCount} | Renommés: ${scanRes.renamedCount}`);
          return ok(scanRes);
        } catch (e) {
          return toolError(e, 'Erreur rescan');
        }
      })
    );

    // 7. get_leveling_config / update_leveling_config
    server.registerTool(
      'update_leveling_config',
      {
        description: 'Met à jour les paramètres de progression/gains d\'XP du serveur.',
        inputSchema: {
          enabled: z.boolean().optional(),
          xp_min: z.number().int().min(1).optional(),
          xp_max: z.number().int().min(1).optional(),
          cooldown: z.number().int().min(0).optional(),
          vocal_xp: z.number().int().min(0).optional(),
          announce_channel: z.string().optional().describe('ID salon, "DM", ou vide (même salon)'),
          announce_message: z.string().optional().describe('Message (ex: "Félicitations {user} ! Tu passes au niveau **{level}** ! 🎉")'),
          stack_rewards: z.boolean().optional(),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ enabled, xp_min, xp_max, cooldown, vocal_xp, announce_channel, announce_message, stack_rewards, key_name }) => {
        try {
          await prisma.levelConfig.update({
            where: { guildId },
            data: {
              ...(enabled !== undefined ? { enabled } : {}),
              ...(xp_min !== undefined ? { xpMin: xp_min } : {}),
              ...(xp_max !== undefined ? { xpMax: xp_max } : {}),
              ...(cooldown !== undefined ? { cooldownSeconds: cooldown } : {}),
              ...(vocal_xp !== undefined ? { vocalXpPerMin: vocal_xp } : {}),
              ...(announce_channel !== undefined ? { levelUpChannelId: announce_channel || null } : {}),
              ...(announce_message !== undefined ? { levelUpMessage: announce_message } : {}),
              ...(stack_rewards !== undefined ? { stackRewards: stack_rewards } : {}),
            }
          });

          await invalidateLevelConfigCache(guildId);

          await audit(key_name, 'Configuration progression MCP', 'Mise à jour de la config de progression', '');
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // Boosts d'XP : périodes où chaque gain d'XP est multiplié.
    server.registerTool(
      'create_xp_boost',
      {
        description: `Programme un boost d'XP : chaque gain d'XP (texte et vocal) est multiplié pendant la période, en plus des multiplicateurs de rôle. Deux boosts qui se chevauchent ne se cumulent pas. ${XP_BOOST_MAX_DAYS} jours au plus.`,
        inputSchema: {
          multiplier: z.number().min(XP_BOOST_MIN_MULTIPLIER).max(XP_BOOST_MAX_MULTIPLIER).describe(`Multiplicateur, de ${XP_BOOST_MIN_MULTIPLIER} à ${XP_BOOST_MAX_MULTIPLIER}`),
          ends_at: z.string().describe('Fin du boost, date ISO 8601'),
          starts_at: z.string().optional().describe('Début, date ISO 8601 ; absent ou passé : tout de suite'),
          label: z.string().optional().describe('Nom affiché dans les annonces'),
          announce_channel_id: z.string().optional().describe('Salon où annoncer le début et la fin ; absent : pas d\'annonce'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ multiplier, ends_at, starts_at, label, announce_channel_id, key_name }) => {
        try {
          const parsed = parseXpBoostInput({ multiplier, endsAt: ends_at, startsAt: starts_at, label, announceChannelId: announce_channel_id }, new Date());
          if (!parsed.ok) return err(XP_BOOST_MCP_ERRORS[parsed.error]);
          if (parsed.value.announceChannelId && !client.guilds.cache.get(guildId)?.channels.cache.has(parsed.value.announceChannelId)) {
            return err('Salon d\'annonce introuvable sur ce serveur');
          }
          const boost = await createXpBoost(guildId, parsed.value, 'mcp');
          await audit(key_name, 'Configuration progression MCP', `Boost d'XP x${parsed.value.multiplier}`, `Jusqu'au ${parsed.value.endsAt.toISOString()}`);
          return ok({ ok: true, boostId: boost.id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'stop_xp_boost',
      {
        description: 'Arrête un boost d\'XP en cours (sa fin est annoncée) ou supprime un boost à venir ou terminé.',
        inputSchema: {
          boost_id: z.string().describe('ID du boost, lu avec get_xp_boosts'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ boost_id, key_name }) => {
        try {
          if (!(await stopOrDeleteXpBoost(guildId, boost_id))) return err('Boost d\'XP introuvable');
          await audit(key_name, 'Configuration progression MCP', 'Arrêt d\'un boost d\'XP', boost_id);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 8. create_level_role_reward / remove_level_role_reward
    server.registerTool(
      'create_level_role_reward',
      {
        description: 'Configure ou met à jour un rôle Discord offert à un niveau spécifique.',
        inputSchema: {
          level: z.number().int().min(1).describe('Niveau requis'),
          role: z.string().describe('Nom ou ID du rôle Discord'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ level, role, key_name }) => {
        const guild = client.guilds.cache.get(guildId);
        const rId = SNOWFLAKE.test(role) ? role : null;
        const discordRole = rId ? guild?.roles.cache.get(rId) : guild?.roles.cache.find(r => r.name.toLowerCase() === role.toLowerCase());
        if (!discordRole) return err(`Rôle "${role}" introuvable`);

        try {
          const reward = await prisma.levelRoleReward.upsert({
            where: { guildId_level: { guildId, level } },
            update: { roleId: discordRole.id },
            create: { guildId, level, roleId: discordRole.id }
          });

          await audit(key_name, 'Configuration progression MCP', `Récompense niveau ${level}`, `Rôle: ${discordRole.name}`);
          return ok({ ok: true, rewardId: reward.id, level, roleName: discordRole.name });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'remove_level_role_reward',
      {
        description: 'Supprime la récompense de rôle pour un niveau.',
        inputSchema: {
          level: z.number().int().min(1).describe('Niveau requis'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ level, key_name }) => {
        try {
          await prisma.levelRoleReward.deleteMany({
            where: { guildId, level }
          });

          await audit(key_name, 'Configuration progression MCP', `Suppression récompense niveau ${level}`, '');
          return ok({ ok: true, level });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 9. update_economy_config
    server.registerTool(
      'update_economy_config',
      {
        description: "Configure l'économie et le RPG de Kotbo. Les paramètres courts restent acceptés ; `settings` donne accès à tous les réglages du dashboard (modules, boutique, marché noir, raid). Un réglage omis n'est pas touché.",
        inputSchema: {
          currency_name: z.string().optional().describe('Nom de la monnaie (ex: "Kotcoins")'),
          currency_emoji: z.string().optional().describe('Emoji de la monnaie'),
          daily_min: rewardAmount.optional(),
          daily_max: rewardAmount.optional(),
          max_energy: z.number().int().min(1).optional(),
          energy_recovery_per_hour: z.number().int().min(0).optional(),
          settings: economySettingsSchema.optional().describe('Réglages complets, mêmes noms que le dashboard'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ currency_name, currency_emoji, daily_min, daily_max, max_energy, energy_recovery_per_hour, settings, key_name }) => {
        try {
          // Même chemin que le dashboard : l'outil écrivait directement en base, sans
          // aucun des contrôles qui empêchent un raid sans annonce ou un marché noir
          // annoncé dans aucun salon.
          const config = await updateEconomySettings(guildId, {
            ...(settings ?? {}),
            ...(currency_name !== undefined ? { currencyName: currency_name } : {}),
            ...(currency_emoji !== undefined ? { currencyEmoji: currency_emoji } : {}),
            ...(daily_min !== undefined ? { dailyRewardMin: daily_min } : {}),
            ...(daily_max !== undefined ? { dailyRewardMax: daily_max } : {}),
            ...(max_energy !== undefined ? { maxEnergy: max_energy } : {}),
            ...(energy_recovery_per_hour !== undefined ? { energyRecoveryPerHour: energy_recovery_per_hour } : {}),
          });

          await audit(key_name, 'Configuration économie MCP', 'Mise à jour des paramètres d\'économie', `Économie active: ${config.enabled}, RPG: ${config.rpgEnabled}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'set_gambling_games',
      {
        description: "Ouvre ou ferme les jeux d'argent (/dice, /roulette, /rps, /guess). Un jeu fermé est refusé à tout le monde, administrateurs compris ; /games ne présente que les jeux ouverts et se ferme avec le dernier. Un jeu omis garde son état. Les salons, rôles et membres réglés sur ces commandes sont conservés. Requiert WRITE_MEMBERS.",
        inputSchema: {
          dice: z.boolean().optional(),
          roulette: z.boolean().optional(),
          rps: z.boolean().optional(),
          guess: z.boolean().optional(),
          all: z.boolean().optional().describe('Ouvre ou ferme tous les jeux d\'un coup, avant les réglages jeu par jeu'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ all, key_name, ...games }) => {
        try {
          const patch: Partial<Record<GamblingCommand, boolean>> = {};
          for (const name of GAMBLING_COMMANDS) {
            const wanted = games[name] ?? all;
            if (typeof wanted === 'boolean') patch[name] = wanted;
          }
          const state = await setGamblingState(guildId, patch);
          const closed = Object.entries(state).filter(([, open]) => !open).map(([name]) => `/${name}`);
          await audit(key_name, 'Jeux d\'argent MCP', 'Mise à jour des jeux d\'argent', closed.length > 0 ? `Fermés : ${closed.join(', ')}` : 'Tous ouverts');
          return ok({ ok: true, games: state });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 10. create_rpg_shop_item
    server.registerTool(
      'create_rpg_shop_item',
      {
        description: "Crée un objet du RPG propre au serveur, ou modifie l'objet du serveur qui porte cet ID. En modification, un champ omis garde sa valeur. Types, raretés et enchantements : voir get_rpg_reference.",
        inputSchema: {
          id: z.string().describe('ID unique de l\'objet (ex: "iron_sword")'),
          name: z.string().optional().describe('Nom de l\'objet (requis à la création)'),
          description: z.string().optional().describe('Description affichée en boutique (requise à la création)'),
          type: z.enum(RPG_ITEM_TYPES).optional().describe('Famille de l\'objet (requise à la création)'),
          price: z.number().int().min(0).optional().describe('Prix d\'achat (requis à la création)'),
          emoji: z.string().optional(),
          rarity: z.enum(RPG_ITEM_RARITIES).optional(),
          level_required: z.number().int().min(0).optional(),
          purchasable: z.boolean().optional().describe('Vendu en boutique'),
          black_market_eligible: z.boolean().optional().describe('Peut sortir au marché noir'),
          salvageable: z.boolean().optional().describe('Peut être démantelé contre une partie des matériaux de sa recette'),
          atk_bonus: z.number().int().min(0).optional().describe('Équipement'),
          def_bonus: z.number().int().min(0).optional().describe('Équipement'),
          spd_bonus: z.number().int().min(0).optional().describe('Équipement'),
          hp_bonus: z.number().int().min(0).optional().describe('Équipement : PV max accordés'),
          hp_restore: z.number().int().min(0).optional().describe('Potion'),
          energy_restore: z.number().int().min(0).optional().describe('Potion'),
          level_xp_reward: z.number().int().min(0).optional().describe('Potion : XP de niveau versée'),
          clan_points_reward: z.number().int().min(0).optional().describe('Potion : points de clan versés'),
          raid_assault_bonus: z.number().int().min(0).optional().describe('Potion : assauts de raid rendus'),
          enchant_id: z.string().optional().describe('Parchemin : enchantement posé'),
          enchant_tier: z.number().int().min(1).optional().describe('Parchemin : palier accordé'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async (args) => {
        const { id, key_name } = args;
        try {
          const existing = await prisma.rpgItem.findUnique({ where: { id } });
          if (existing && existing.guildId !== guildId) {
            return err("Cet objet existe déjà et appartient à un autre serveur ou est un objet global.");
          }

          // En modification, l'objet existant sert de base : sans ça, un appel qui ne
          // voulait changer que le prix remettait tous les bonus à zéro.
          const base: Partial<RpgItemPayload> = existing ? {
            name: existing.name,
            description: existing.description,
            emoji: existing.emoji,
            type: existing.type as RpgItemPayload['type'],
            price: existing.price,
            rarity: existing.rarity as RpgItemPayload['rarity'],
            levelRequired: existing.levelRequired,
            purchasable: existing.purchasable,
            blackMarketEligible: existing.blackMarketEligible,
            salvageable: existing.salvageable,
            atkBonus: existing.atkBonus,
            defBonus: existing.defBonus,
            spdBonus: existing.spdBonus,
            hpBonus: existing.hpBonus,
            hpRestore: existing.hpRestore,
            energyRestore: existing.energyRestore,
            levelXpReward: existing.levelXpReward,
            clanPointsReward: existing.clanPointsReward,
            raidAssaultBonus: existing.raidAssaultBonus,
            enchantId: existing.enchantId,
            enchantTier: existing.enchantTier,
          } : {};

          const sent: Partial<RpgItemPayload> = {
            name: args.name,
            description: args.description,
            type: args.type,
            price: args.price,
            emoji: args.emoji,
            rarity: args.rarity,
            levelRequired: args.level_required,
            purchasable: args.purchasable,
            blackMarketEligible: args.black_market_eligible,
            salvageable: args.salvageable,
            atkBonus: args.atk_bonus,
            defBonus: args.def_bonus,
            spdBonus: args.spd_bonus,
            hpBonus: args.hp_bonus,
            hpRestore: args.hp_restore,
            energyRestore: args.energy_restore,
            levelXpReward: args.level_xp_reward,
            clanPointsReward: args.clan_points_reward,
            raidAssaultBonus: args.raid_assault_bonus,
            enchantId: args.enchant_id,
            enchantTier: args.enchant_tier,
          };
          const payload = { ...base } as RpgItemPayload;
          for (const [field, value] of Object.entries(sent)) {
            if (value !== undefined) (payload as Record<string, unknown>)[field] = value;
          }

          const { item, created } = await saveGuildShopItem(guildId, payload, { createWithId: id });

          await audit(key_name, 'Configuration économie MCP', `${created ? 'Nouvel' : 'Modification'} objet boutique RPG : ${item.name}`, `Type: ${item.type} | Prix: ${item.price}`);
          return ok({ ok: true, itemId: item.id, name: item.name, created });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'delete_rpg_shop_item',
      {
        description: 'Supprime un objet de la boutique RPG. Requiert WRITE_MEMBERS.',
        inputSchema: {
          id: z.string().describe('ID unique de l\'objet à supprimer'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ id, key_name }) => {
        try {
          const { item, unequippedCount } = await adminDeleteShopItem(guildId, id);

          await audit(key_name, 'Configuration économie MCP', `Objet boutique RPG supprimé: ${item.name}`, `ID: ${id}${unequippedCount > 0 ? ` | Déséquipé de ${unequippedCount} profil(s)` : ''}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'create_role',
      {
        description: 'Crée un nouveau rôle sur le serveur Discord. Requiert WRITE_MEMBERS.',
        inputSchema: {
          name: z.string().describe('Nom du rôle'),
          color: z.string().optional().describe('Couleur hexadécimale (ex: "#FF0000")'),
          hoist: z.boolean().optional().describe('Afficher les membres ayant ce rôle séparément des autres'),
          mentionable: z.boolean().optional().describe('Permettre à tout le monde de mentionner ce rôle'),
          permissions: z.array(z.string()).optional().describe('Liste de permissions Discord à accorder (ex: ["ManageGuild","KickMembers","BanMembers"])'),
          reason: z.string().optional().describe('Raison de la création (pour l\'audit Discord)'),
          approval_id: z.string().optional().describe(APPROVAL_ID_DESCRIPTION),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ name, color, hoist, mentionable, permissions, gradient_end_color, holographic, icon_url, unicode_emoji, reason, approval_id, key_name }) => {
        try {
          const guild = client.guilds.cache.get(guildId);
          if (!guild) return err('Serveur Discord introuvable');

          let permBits: bigint | undefined;
          if (permissions && permissions.length > 0) {
            permBits = 0n;
            for (const p of permissions) {
              const bit = PermissionFlagsBits[p as keyof typeof PermissionFlagsBits];
              if (bit === undefined) return err(`Permission inconnue : « ${p} ». Exemples valides : ViewChannel, SendMessages, Administrator, ManageGuild…`);
              permBits |= bit;
            }
          }

          if (permBits !== undefined && roleGrantsAdministrator(permBits)) {
            const guardResult = await guardAdminGrant({
              client,
              guild,
              actorId: null,
              requestedVia: 'MCP',
              type: 'ROLE_CREATE',
              permissionBits: permBits,
              targetRoleName: name,
              pendingRoleCreatePayload: {
                name,
                color: color || undefined,
                hoist: hoist ?? false,
                mentionable: mentionable ?? false,
                reason: reason || 'Créé via MCP (approuvé)',
              },
              requestReason: `via MCP (clé: ${key_name ?? 'agent'})`,
            });
            if (guardResult.blocked) {
              await audit(key_name, 'Création rôle MCP - bloquée (Admin Lock)', name, `Demande ${guardResult.requestId}`);
              return ok({
                ok: true,
                pendingApproval: true,
                requestId: guardResult.requestId,
                message: "Ce rôle inclut ADMINISTRATOR : une demande d'approbation a été envoyée, le rôle ne sera créé qu'après validation.",
              });
            }
          }

          const style = await roleStyleOptions({ color, gradient_end_color, holographic, icon_url, unicode_emoji });
          const gained = gainedElevatedPermissions(0n, permBits ?? 0n);
          const refusal = await elevationRefusal(guildId, approval_id, `create_role:${name}:${gained.join(',')}`, gained);
          if (refusal) return refusal;

          const role = await guild.roles.create({
            name,
            // Avec `colors`, la couleur simple est redondante et refusée par Discord.
            ...(style.colors ? {} : { color: color || undefined }),
            ...style,
            hoist: hoist ?? false,
            mentionable: mentionable ?? false,
            permissions: permBits !== undefined ? permBits : undefined,
            reason: reason || 'Créé via MCP',
          });

          await audit(key_name, 'Création rôle MCP', name, `ID: ${role.id}`);
          return ok({ ok: true, roleId: role.id, name: role.name });
        } catch (e) {
          return toolError(e, 'Erreur lors de la création du rôle');
        }
      })
    );

    server.registerTool(
      'update_role',
      {
        description: 'Met à jour les propriétés d\'un rôle existant sur le serveur Discord. Requiert WRITE_MEMBERS.',
        inputSchema: {
          role: z.string().describe('Nom ou ID du rôle à modifier'),
          name: z.string().optional().describe('Nouveau nom du rôle'),
          color: z.string().optional().describe('Nouvelle couleur hexadécimale (ex: "#00FF00")'),
          hoist: z.boolean().optional().describe('Afficher les membres ayant ce rôle séparément'),
          mentionable: z.boolean().optional().describe('Rendre le rôle mentionnable'),
          ...ROLE_STYLE_SCHEMA,
          reason: z.string().optional().describe('Raison de la modification'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ role, name, color, hoist, mentionable, gradient_end_color, holographic, icon_url, unicode_emoji, reason, key_name }) => {
        try {
          const guild = client.guilds.cache.get(guildId);
          if (!guild) return err('Serveur Discord introuvable');

          const roleId = SNOWFLAKE.test(role) ? role : null;
          const discordRole = roleId
            ? guild.roles.cache.get(roleId)
            : guild.roles.cache.find((r) => r.name.toLowerCase() === role.toLowerCase());

          if (!discordRole) return err(`Rôle « ${role} » introuvable`);

          const style = await roleStyleOptions({ color, gradient_end_color, holographic, icon_url, unicode_emoji });
          const updated = await discordRole.edit({
            name: name !== undefined ? name : undefined,
            ...(style.colors ? {} : { color: color !== undefined ? color : undefined }),
            ...style,
            hoist: hoist !== undefined ? hoist : undefined,
            mentionable: mentionable !== undefined ? mentionable : undefined,
            reason: reason || 'Modifié via MCP',
          });

          await audit(key_name, 'Mise à jour rôle MCP', discordRole.name, `ID: ${discordRole.id}`);
          return ok({ ok: true, roleId: discordRole.id, name: updated.name });
        } catch (e) {
          return toolError(e, 'Erreur lors de la modification du rôle');
        }
      })
    );

    server.registerTool(
      'delete_role',
      {
        description: 'Supprime un rôle existant sur le serveur Discord. Requiert WRITE_MEMBERS.',
        inputSchema: {
          role: z.string().describe('Nom ou ID du rôle à supprimer'),
          reason: z.string().optional().describe('Raison de la suppression'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', async ({ role, reason, key_name }) => {
        try {
          const guild = client.guilds.cache.get(guildId);
          if (!guild) return err('Serveur Discord introuvable');

          const roleId = SNOWFLAKE.test(role) ? role : null;
          const discordRole = roleId
            ? guild.roles.cache.get(roleId)
            : guild.roles.cache.find((r) => r.name.toLowerCase() === role.toLowerCase());

          if (!discordRole) return err(`Rôle « ${role} » introuvable`);

          await discordRole.delete(reason || 'Supprimé via MCP');

          await audit(key_name, 'Suppression rôle MCP', discordRole.name, `ID: ${discordRole.id}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e, 'Erreur lors de la suppression du rôle');
        }
      })
    );

  }
}
