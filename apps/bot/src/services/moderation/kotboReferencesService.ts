/**
 * « Quels réglages Kotbo utilisent ce rôle / ce salon ? »
 *
 * Plutôt qu'une liste de champs tenue à la main (qui se périme à chaque
 * module), on lit les lignes de configuration du serveur et on repère tout
 * champ nommé `…RoleId(s)` ou `…ChannelId(s)` qui contient l'identifiant.
 * shortcut: les identifiants rangés dans des champs JSON ne sont pas vus, sauf ceux des menus de rôles ; à étendre si un autre module important les y range.
 */
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import type { BotLocale } from '../../utils/i18n.js';

export type ReferenceKind = 'role' | 'channel';
export type KotboReference = { source: string; field: string };

const FIELD_PATTERN: Record<ReferenceKind, RegExp> = {
  role: /(^r|R)oleIds?$/,
  channel: /(^c|C)hannelIds?$/,
};

/** Noms des champs de `row` (du type voulu) qui pointent vers `id`. */
export function matchingFields(row: Record<string, unknown>, kind: ReferenceKind, id: string): string[] {
  const pattern = FIELD_PATTERN[kind];
  return Object.entries(row)
    .filter(([key, value]) => pattern.test(key) && (value === id || (Array.isArray(value) && value.includes(id))))
    .map(([key]) => key);
}

/** `captchaUnverifiedRoleId` → `captcha unverified role` */
export function humanizeField(field: string): string {
  return field
    .replace(/Ids?$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase();
}

type Row = Record<string, unknown>;
type Source = { fr: string; en: string; load: (guildId: string) => Promise<Row[] | Row | null> };

const one = <T>(p: Promise<T | null>) => p as Promise<Row | null>;
const many = <T>(p: Promise<T[]>) => p as unknown as Promise<Row[]>;

/** Les rôles d'un menu sont dans ses boutons, rangés en JSON. */
export function menuRow<T extends { options: unknown }>(menu: T): T & { roleIds: unknown[] } {
  const options = Array.isArray(menu.options) ? menu.options as Array<{ roleId?: unknown } | null> : [];
  return { ...menu, roleIds: options.map((option) => option?.roleId) };
}

const SOURCES: Source[] = [
  { fr: 'Réglages du serveur', en: 'Server settings', load: (id) => one(prisma.guild.findUnique({ where: { id } })) },
  { fr: 'Accueil', en: 'Welcome', load: (guildId) => one(prisma.welcomeConfig.findUnique({ where: { guildId } })) },
  { fr: 'Fil d’accueil', en: 'Welcome thread', load: (guildId) => one(prisma.welcomeThreadConfig.findUnique({ where: { guildId } })) },
  { fr: 'Protection (Shield, captcha, jail)', en: 'Protection (Shield, captcha, jail)', load: (guildId) => one(prisma.raidProtectionConfig.findUnique({ where: { guildId } })) },
  { fr: 'AutoMod', en: 'AutoMod', load: (guildId) => one(prisma.autoModConfig.findUnique({ where: { guildId } })) },
  { fr: 'Automod des tags', en: 'Tag automod', load: (guildId) => one(prisma.tagAutomodConfig.findUnique({ where: { guildId } })) },
  { fr: 'Détection de spam', en: 'Spam detection', load: (guildId) => one(prisma.spamDetectionConfig.findUnique({ where: { guildId } })) },
  { fr: 'Logs d’audit', en: 'Audit logs', load: (guildId) => one(prisma.auditLoggerConfig.findUnique({ where: { guildId } })) },
  { fr: 'Niveaux', en: 'Levels', load: (guildId) => one(prisma.levelConfig.findUnique({ where: { guildId } })) },
  { fr: 'Économie', en: 'Economy', load: (guildId) => one(prisma.economyConfig.findUnique({ where: { guildId } })) },
  { fr: 'Réputation', en: 'Reputation', load: (guildId) => one(prisma.reputationConfig.findUnique({ where: { guildId } })) },
  { fr: 'Anniversaires', en: 'Birthdays', load: (guildId) => one(prisma.birthdayConfig.findUnique({ where: { guildId } })) },
  { fr: "L'Archipel", en: 'The Archipelago', load: (guildId) => one(prisma.archipelagoConfig.findUnique({ where: { guildId } })) },
  { fr: 'Giveaways', en: 'Giveaways', load: (guildId) => one(prisma.giveawayConfig.findUnique({ where: { guildId } })) },
  { fr: 'Suggestions', en: 'Suggestions', load: (guildId) => one(prisma.suggestionConfig.findUnique({ where: { guildId } })) },
  { fr: 'Starboard', en: 'Starboard', load: (guildId) => one(prisma.starboardConfig.findUnique({ where: { guildId } })) },
  { fr: 'Appels de ban', en: 'Ban appeals', load: (guildId) => one(prisma.banAppealConfig.findUnique({ where: { guildId } })) },
  { fr: 'Tutorat', en: 'Tutoring', load: (guildId) => one(prisma.tutoringConfig.findUnique({ where: { guildId } })) },
  { fr: 'Bien-être', en: 'Wellbeing', load: (guildId) => one(prisma.wellbeingConfig.findUnique({ where: { guildId } })) },
  { fr: 'Santé des salons', en: 'Channel health', load: (guildId) => one(prisma.channelHealthConfig.findUnique({ where: { guildId } })) },
  { fr: 'IA de modération', en: 'Moderation AI', load: (guildId) => one(prisma.aegisConfig.findUnique({ where: { guildId } })) },
  { fr: 'Classé', en: 'Ranked', load: (guildId) => one(prisma.rankedConfig.findUnique({ where: { guildId } })) },
  { fr: 'Modules', en: 'Modules', load: (guildId) => many(prisma.dashboardFeatureConfig.findMany({ where: { guildId } })) },
  { fr: 'Accès au dashboard', en: 'Dashboard access', load: (guildId) => many(prisma.dashboardFeatureRoleAccess.findMany({ where: { guildId } })) },
  { fr: 'Auto-Thread', en: 'Auto-Thread', load: (guildId) => many(prisma.autoThreadConfig.findMany({ where: { guildId } })) },
  { fr: 'Panneaux de discussion', en: 'Discussion panels', load: (guildId) => many(prisma.threadPanel.findMany({ where: { guildId } })) },
  { fr: 'Messages épinglés (sticky)', en: 'Sticky messages', load: (guildId) => many(prisma.stickyMessage.findMany({ where: { guildId } })) },
  { fr: 'Réponses automatiques', en: 'Auto responses', load: (guildId) => many(prisma.autoResponse.findMany({ where: { guildId } })) },
  { fr: 'Menus de rôles', en: 'Role menus', load: async (guildId) => (await prisma.reactionRoleMenu.findMany({ where: { guildId } })).map(menuRow) },
  { fr: 'Récompenses de niveau', en: 'Level rewards', load: (guildId) => many(prisma.levelRoleReward.findMany({ where: { guildId } })) },
  { fr: 'Paliers de réputation', en: 'Reputation tiers', load: (guildId) => many(prisma.reputationTier.findMany({ where: { guildId } })) },
  { fr: 'Rangs du classé', en: 'Ranked tiers', load: (guildId) => many(prisma.rankedTierRole.findMany({ where: { guildId } })) },
  { fr: 'Boutique', en: 'Shop', load: (guildId) => many(prisma.shopOffer.findMany({ where: { guildId } })) },
  { fr: 'Règles de l’automod des tags', en: 'Tag automod rules', load: (guildId) => many(prisma.tagAutomodRule.findMany({ where: { guildId } })) },
  { fr: 'Logs par événement', en: 'Per-event logs', load: (guildId) => many(prisma.guildLogEventConfig.findMany({ where: { guildId } })) },
  { fr: 'Grades du staff', en: 'Staff ranks', load: (guildId) => many(prisma.staffRole.findMany({ where: { guildId } })) },
  { fr: 'Hiérarchies du staff', en: 'Staff hierarchies', load: (guildId) => many(prisma.staffHierarchy.findMany({ where: { guildId } })) },
  { fr: 'Liste du staff', en: 'Staff list', load: (guildId) => many(prisma.staffListPanel.findMany({ where: { guildId } })) },
  { fr: 'Recrutement', en: 'Recruitment', load: (guildId) => many(prisma.recruitmentPanel.findMany({ where: { guildId } })) },
  { fr: 'Menu d’accueil', en: 'Welcome menu', load: (guildId) => many(prisma.welcomeMenuPage.findMany({ where: { guildId } })) },
  { fr: 'Forum du site', en: 'Site forum', load: (guildId) => many(prisma.siteForumCategory.findMany({ where: { guildId } })) },
  { fr: 'Classements automatiques', en: 'Auto leaderboards', load: (guildId) => many(prisma.autoLeaderboard.findMany({ where: { guildId } })) },
  { fr: 'Drops', en: 'Drops', load: (guildId) => many(prisma.dropConfig.findMany({ where: { guildId } })) },
];

/** Réglages Kotbo qui pointent vers ce rôle ou ce salon, dédoublonnés et localisés. */
export async function findKotboReferences(guildId: string, kind: ReferenceKind, id: string, locale: BotLocale): Promise<KotboReference[]> {
  const results = await Promise.all(SOURCES.map(async (source) => {
    try {
      const loaded = await source.load(guildId);
      const rows = loaded == null ? [] : Array.isArray(loaded) ? loaded : [loaded];
      const fields = new Set(rows.flatMap((row) => {
        const matched = matchingFields(row, kind, id);
        // Pour les modules, le nom lisible du module dit plus que le nom du champ.
        const featureName = typeof row.featureName === 'string' ? row.featureName : null;
        return matched.map((field) => (featureName ? `${featureName} · ${humanizeField(field)}` : humanizeField(field)));
      }));
      return [...fields].map((field) => ({ source: source[locale], field }));
    } catch (err) {
      // Une table absente ou en migration ne doit pas priver la fiche du reste.
      logger.debug('KotboReferences', `Source ${source.en} illisible: ${String(err)}`);
      return [];
    }
  }));
  return results.flat();
}
